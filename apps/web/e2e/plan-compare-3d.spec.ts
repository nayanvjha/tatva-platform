import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-102 walk in a real browser (projects plan-compare-3d at 1440 by 900 and
// plan-compare-3d-phone at 390 by 844 with touch): a one-floor 3 bedroom home on a 40 by 50 ft
// plot is described and three designs come back. "Compare designs", then two are picked for 3D
// ("Compare in 3D: choose two options") and "See both in 3D" opens. On a laptop both views sit side
// by side: "From above" and "Front" apply to both, a drag on one turns the other the same way
// (read through `window.__plan3d.view(name).camera()`, the BF-100 test hook, only when
// APP_ENV=test). On the phone one view and the "Option A" and "Option B" toggle; switching keeps
// the turn. "Choose Option B" opens Option B in the workspace (its 3D room labels match). axe-core
// finds no serious or critical violation; nothing scrolls sideways. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-compare-3d*'
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_COMPARE_3D_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-102';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}
interface Cam {
  yaw: number;
  pitch: number;
  dist: number;
}
interface Hook {
  camera: () => Cam;
  view: (name: string) => { camera: () => Cam } | null;
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Document, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
  });
  const bad = result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${label}: ${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
    );
  expect(bad).toEqual([]);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Describes the home and answers the questions until the designs are made. */
async function describeHome(page: Page, sentence: string) {
  await page.getByRole('textbox', { name: 'Describe your home in your own words' }).fill(sentence);
  await page.getByRole('button', { name: 'Start my design' }).click();
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const answers = [
    'One floor',
    'East',
    'No parking after all',
    'No, design based on my other preferences',
  ];
  for (let i = 0; i < 8; i++) {
    if (await make.isVisible()) break;
    let clicked = false;
    for (const a of answers) {
      const b = page.getByRole('button', { name: a, exact: true });
      if ((await b.count()) && (await b.first().isVisible()) && (await b.first().isEnabled())) {
        await b.first().click();
        clicked = true;
        break;
      }
    }
    if (!clicked) await page.waitForTimeout(300);
  }
  await make.click();
  await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
}

const plan = (page: Page) => page.locator('main[data-plan-area]');

const viewCam = (page: Page, name: string) =>
  page.evaluate(
    (n) => (window as unknown as { __plan3d: Hook }).__plan3d.view(n)?.camera() ?? null,
    name,
  );

/** The room labels a 3D view shows (name and size), sorted; the label layer is plain text. */
const labelsIn = (view: Locator) =>
  view
    .locator('[aria-hidden="true"] > div')
    .evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()).sort());

test.describe('Compare options in 3D (BF-102)', () => {
  test.skip(process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on', 'Simple mode switch is off');

  test('three designs, choose two, see both in 3D, choose Option B', async ({ page }, info) => {
    test.setTimeout(300_000);
    mkdirSync(SHOTS, { recursive: true });
    const onPhone = info.project.name.endsWith('-phone');
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await describeHome(page, 'A 3 bedroom house on a 40 by 50 feet plot, east facing');
    const list = plan(page).getByRole('list', { name: 'Designs' });
    await expect(list).toBeVisible({ timeout: 120_000 });
    await expect(list.locator(':scope > li article')).toHaveCount(3);

    // Compare, then pick two for 3D.
    await plan(page).getByRole('button', { name: 'Compare designs' }).click();
    const compare = plan(page).getByRole('region', { name: 'Compare designs' });
    await expect(compare).toBeVisible();
    const pick = compare.getByRole('group', { name: 'Compare in 3D: choose two options' });
    await expect(pick).toBeVisible();
    const open = compare.getByRole('button', { name: 'See both in 3D' });
    await expect(open).toBeDisabled();
    await pick.getByRole('button', { name: 'Design A', exact: true }).click();
    await pick.getByRole('button', { name: 'Design B', exact: true }).click();
    await expect(open).toBeEnabled();
    await open.click();

    const c3 = plan(page).getByRole('region', { name: 'See both in 3D' });
    await expect(c3).toBeVisible();
    const viewA = c3.getByTestId('compare3d-A');
    const viewB = c3.getByTestId('compare3d-B');

    if (!onPhone) {
      // Side by side: both canvases, each named.
      await expect(viewA.getByRole('img', { name: '3D view of Option A' })).toBeVisible({
        timeout: 60_000,
      });
      await expect(viewB.getByRole('img', { name: '3D view of Option B' })).toBeVisible({
        timeout: 60_000,
      });
      await page.waitForFunction(() => {
        const h = (window as unknown as { __plan3d?: Hook }).__plan3d;
        return !!h && !!h.view('A') && !!h.view('B');
      });
      const colA = c3.locator('li', { has: page.getByTestId('compare3d-A') });
      const colB = c3.locator('li', { has: page.getByTestId('compare3d-B') });
      await expect(colA).toContainText('Option A');
      await expect(colB).toContainText('Option B');

      // "From above" from A's side, then "Front" from B's: each applies to both.
      await colA.getByRole('button', { name: 'From above', exact: true }).click();
      for (const col of [colA, colB])
        await expect(col.getByRole('button', { name: 'From above', exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      await colB.getByRole('button', { name: 'Front', exact: true }).click();
      for (const col of [colA, colB])
        await expect(col.getByRole('button', { name: 'Front', exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      await page.waitForTimeout(600); // the preset glide (at most 400 ms)

      // A drag on A turns B the same way.
      const before = (await viewCam(page, 'B'))!;
      const box = (await viewA.locator('canvas').boundingBox())!;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 3;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx - 80, cy + 20, { steps: 8 });
      await page.mouse.up();
      const a = (await viewCam(page, 'A'))!;
      const b = (await viewCam(page, 'B'))!;
      expect(Math.abs(b.yaw - before.yaw)).toBeGreaterThan(0.05);
      expect(b.yaw).toBeCloseTo(a.yaw, 6);
      expect(b.pitch).toBeCloseTo(a.pitch, 6);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, 'side-by-side.png') });
    } else {
      // One view and the toggle.
      const toggle = c3.getByRole('group', { name: 'Which option to show' });
      await expect(toggle.getByRole('button', { name: 'Option A' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(viewA.getByRole('img', { name: '3D view of Option A' })).toBeVisible({
        timeout: 60_000,
      });
      await expect(c3.locator('canvas')).toHaveCount(1);
      await page.waitForFunction(() => !!(window as unknown as { __plan3d?: Hook }).__plan3d);
      await c3.getByRole('button', { name: 'From above', exact: true }).click();
      await c3.getByRole('button', { name: 'Front', exact: true }).click();
      await page.waitForTimeout(600);
      await c3.getByRole('button', { name: 'Turn left', exact: true }).click();
      const a = (await viewCam(page, 'A'))!;
      await toggle.getByRole('button', { name: 'Option B' }).click();
      await expect(viewB.getByRole('img', { name: '3D view of Option B' })).toBeVisible({
        timeout: 60_000,
      });
      await expect(c3.locator('canvas')).toHaveCount(1);
      await page.waitForFunction(
        () => !!(window as unknown as { __plan3d?: Hook }).__plan3d?.view('B'),
      );
      const b = (await viewCam(page, 'B'))!;
      expect(b.yaw).toBeCloseTo(a.yaw, 6);
      expect(b.pitch).toBeCloseTo(a.pitch, 6);
      await expect(c3.getByRole('button', { name: 'Front', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      for (const name of ['Option A', 'Option B', 'Choose Option A', 'Choose Option B']) {
        const h = (await c3.getByRole('button', { name, exact: true }).boundingBox())!.height;
        expect(h, name).toBeGreaterThanOrEqual(44);
      }
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, 'toggle-390.png') });
    }
    expect(await noSidewaysScroll(page)).toBe(true);
    await serious(page, 'compare in 3D');

    // "Choose Option B" opens Option B: the workspace's 3D labels are Option B's.
    const labelsB = await labelsIn(viewB);
    expect(labelsB.length).toBeGreaterThan(0);
    await c3.getByRole('button', { name: 'Choose Option B', exact: true }).click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="compare-3d"]')).toHaveCount(0);
    await page.getByTestId('see-3d').click();
    const ws = page.getByTestId('view3d');
    await expect(ws.locator('canvas')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => labelsIn(ws)).toEqual(labelsB);
  });
});
