import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// DS-027 behaviour script in a real browser: draw a wall chain, close a room, add a door and a
// window, drag a wall, stretch a room side, drag a corner, undo twice, redo once, measure, then
// export the plan JSON. Run it on the commit before the canvas change and on the branch tip; the
// two files must be identical. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_BEHAVIOUR=1 PLAN_BEHAVIOUR_LABEL=before \
//     pnpm --filter @tatva/web exec playwright test --project=plan-behaviour
// Set PLAN_BEHAVIOUR_EXPECT=<path of the "before" file> to compare in the same run.
// The same steps run in jsdom on every check (src/components/plan-studio/canvas/behaviour.test.tsx).
const BASE = 'http://localhost:3000';
const LABEL = process.env.PLAN_BEHAVIOUR_LABEL ?? 'after';
const OUT = process.env.PLAN_BEHAVIOUR_OUT ?? 'test-results/plan-behaviour';
const ID = 'fixture-blank';

async function at(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => {
      const svg = document.querySelector('svg[role="application"]') as SVGSVGElement;
      const m = svg.getScreenCTM()!;
      return { x: m.a * px! + m.c * py! + m.e, y: m.b * px! + m.d * py! + m.f };
    },
    [x, y],
  );
}

async function click(page: Page, x: number, y: number) {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y);
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await at(page, from[0], from[1]);
  const b = await at(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

test.describe('Plan canvas behaviour (DS-027)', () => {
  test.skip(!process.env.PLAN_BEHAVIOUR, 'set PLAN_BEHAVIOUR=1 (and PLAN_STUDIO_E2E=on) to run');

  test('the scripted edit gives the same plan JSON', async ({ page }) => {
    await page.goto(`${BASE}/studio/plan?fixture=blank`, { waitUntil: 'load' });
    await expect(page.getByText('Test plan', { exact: true })).toBeVisible();
    const svg = page.locator('svg[role="application"]');
    await expect(svg).toBeVisible();
    // Wall chain round a room (a blank plan opens with the Wall tool).
    for (const [x, y] of [
      [1_000, 1_000],
      [5_000, 1_000],
      [5_000, 4_000],
      [1_000, 4_000],
      [1_000, 1_000],
    ] as const) {
      // Pause between clicks so two clicks never count as a double-click.
      await click(page, x + 40, y - 30);
      await page.waitForTimeout(400);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('d');
    await click(page, 3_000, 1_040);
    await page.keyboard.press('n');
    await click(page, 4_970, 2_500);
    await page.keyboard.press('v');
    await drag(page, [1_000, 2_500], [600, 2_500]);
    await click(page, 2_800, 2_500);
    await page.getByRole('button', { name: 'Grow' }).click();
    await svg.focus();
    await click(page, 4_000, 1_000);
    await drag(page, [5_300, 1_000], [5_800, 700]);
    await svg.focus();
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+y');
    await page.keyboard.press('m');
    await click(page, 1_000, 1_000);
    await click(page, 4_000, 3_000);
    // The editor saves 500 ms after the last change.
    await page.waitForTimeout(1_000);
    const json = await page.evaluate(
      (id) => window.localStorage.getItem(`tatva.plans.plan.v1.${id}`),
      ID,
    );
    expect(json).not.toBeNull();
    const pretty = `${JSON.stringify(JSON.parse(json!), null, 2)}\n`;
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `plan-${LABEL}.json`), pretty);
    if (process.env.PLAN_BEHAVIOUR_EXPECT)
      expect(pretty).toBe(readFileSync(process.env.PLAN_BEHAVIOUR_EXPECT, 'utf8'));
  });
});
