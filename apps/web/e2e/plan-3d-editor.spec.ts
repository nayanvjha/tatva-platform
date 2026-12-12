import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// AHS-P05.2 walk in a real browser (projects plan-3d-editor at 1440 by 900, -1024 at 1024 by 768
// and -768 at 768 by 1024), on the third test server (port 3011) whose API answers the stored
// `editor_3d` switch on (EDITOR_3D is not set there, so this also checks the stored-switch path).
// The furnished test plan opens in Professional; "3D" opens the 3D editor. A real mouse clicks
// the sofa at `window.__plan3d.screenPointOfObject` (the read-only test hook) and the details say
// "Sofa selected" with its plan sizes. Where the scene list shows (1440), the table is selected
// from the tree with the keyboard alone, and axe-core checks the tree. "Back to plan" shows the
// same piece selected on the 2D plan. Screenshots and the hover timing go to the record folder.
// Run with the plan specs on:
//   PLAN_STUDIO_E2E=on pnpm --filter @tatva/web exec playwright test --project='plan-3d-editor*'
const BASE = 'http://localhost:3011';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_3D_EDITOR_OUT ??
  '../../../TATVA-AI-HOUSES-SCULTA-RESEARCH/BENCHMARK-OUTPUTS/AHS-P05.2';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}
interface Hook {
  screenPointOfObject: (id: string, part?: string) => { x: number; y: number } | null;
  hoverMs: () => number;
}

async function serious(page: Page, selector: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async (sel) => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.querySelector(sel)!, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
  }, selector);
  const bad = result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`);
  expect(bad).toEqual([]);
}

const pointOf = (page: Page, id: string) =>
  page.evaluate(
    (x) => (window as unknown as { __plan3d: Hook }).__plan3d.screenPointOfObject(x),
    id,
  );

test.describe('3D editor selection (AHS-P05.2)', () => {
  test('select in the viewport and the scene list, and see the same in 2D', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    const w = page.viewportSize()?.width ?? 0;
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${w}-${name}.png` });
    await page.goto(`${BASE}/studio/plan?fixture=furnished`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    await page
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: '3D', exact: true })
      .click();
    const shell = page.getByTestId('editor3d-shell');
    await expect(shell).toBeVisible();
    await page.waitForFunction(
      () => !!(window as unknown as { __plan3d?: Hook }).__plan3d?.screenPointOfObject,
    );
    await expect(page.locator('[data-testid="view3d"] canvas')).toBeVisible();
    // Box select is a Professional tool: not offered below 1024, where the Simple panels show.
    await expect(page.getByRole('button', { name: 'Box select' })).toHaveCount(w < 1024 ? 0 : 1);
    await shot('1-open');

    // A real click on the sofa in the 3D view (pointer up, inside the tap slop).
    const sofa = await pointOf(page, 'sofa_1');
    expect(sofa).not.toBeNull();
    await page.mouse.move(sofa!.x, sofa!.y);
    await page.mouse.click(sofa!.x, sofa!.y);
    const line = shell.getByTestId('editor3d-selection').first();
    await expect(line).toHaveText('Sofa selected, 1800 by 800 by 750 millimetres');
    await expect(page.locator('[data-testid="view3d"] canvas')).toHaveAttribute(
      'aria-label',
      /Sofa selected, 1800 by 800 by 750 millimetres\.$/,
    );
    const hoverMs = await page.evaluate(() =>
      (window as unknown as { __plan3d: Hook }).__plan3d.hoverMs(),
    );
    await shot('2-viewport-selected');

    let expected = /^Sofa/;
    const tree = page.getByRole('tree', { name: 'Scene' });
    if (await tree.isVisible()) {
      await expect(tree.locator('[data-key="furniture:sofa_1"]')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      // The table from the scene list with the keyboard alone.
      await tree.locator('[data-key="furniture:sofa_1"]').focus();
      for (let i = 0; i < 20; i++) {
        const k = await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.key);
        if (k === 'furniture:table_1') break;
        await page.keyboard.press('ArrowUp');
      }
      await page.keyboard.press('Enter');
      await expect(line).toHaveText('Table selected, 1200 by 600 by 750 millimetres');
      await expect(tree.locator('[data-key="furniture:table_1"]')).toContainText('Selected');
      await serious(page, '[data-testid="scene-tree"]');
      await shot('3-tree-selected');
      expected = /^Table/;
    }

    await shell.getByRole('button', { name: 'Back to plan' }).first().click();
    await expect(shell).toBeHidden();
    const marked = page.locator('polygon[data-kind="furniture"][data-selected="true"]');
    await expect(marked).toHaveCount(1);
    await expect(marked).toHaveAttribute('aria-label', expected);
    await shot('4-back-in-2d');

    writeFileSync(
      `${SHOTS}/${w}-record.json`,
      JSON.stringify({ width: w, hover_raycast_ms: hoverMs, console_errors: errors }, null, 2),
    );
  });
});

// AHS-P05.4: the object inspector in a real browser, same server and widths. A real click on the
// sofa in 3D, then its width typed in the inspector ("Details", or the sheet at 768) and applied
// with Enter: the details line and the 3D view's own description (`aria-label` of the canvas, the
// words its outline is drawn from) say 2000, and "Back to plan" shows the 2D sofa at 2,000 mm.
// Back in 3D, one Mod+Z puts 1800 back. Where Professional shows (1024 and up), the modelled
// table's width is a family parameter: typing 1500 resizes it through its part spec. axe-core
// checks the inspector. Screenshots go to the AHS-P05.4 record folder.
const SHOTS_P054 =
  process.env.PLAN_3D_INSPECTOR_OUT ??
  '../../../TATVA-AI-HOUSES-SCULTA-RESEARCH/BENCHMARK-OUTPUTS/AHS-P05.4';

test.describe('3D editor object inspector (AHS-P05.4)', () => {
  test('type a width in the inspector, see it in 3D and 2D, undo', async ({ page }) => {
    // A long walk (3D, 2D and back, undo, the table): three widths in parallel pass 30 s.
    test.setTimeout(120_000);
    mkdirSync(SHOTS_P054, { recursive: true });
    const w = page.viewportSize()?.width ?? 0;
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    const crashes: string[] = [];
    page.on('pageerror', (e) => crashes.push(e.message));
    const missing: string[] = [];
    page.on('response', (r) => {
      if (r.status() >= 400) missing.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    const shot = (name: string) => page.screenshot({ path: `${SHOTS_P054}/${w}-${name}.png` });
    await page.goto(`${BASE}/studio/plan?fixture=furnished`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    const open3d = () =>
      page.getByRole('group', { name: 'View' }).getByRole('button', { name: '3D', exact: true });
    await open3d().click();
    const shell = page.getByTestId('editor3d-shell');
    await expect(shell).toBeVisible();
    await page.waitForFunction(
      () => !!(window as unknown as { __plan3d?: Hook }).__plan3d?.screenPointOfObject,
    );
    const canvas = page.locator('[data-testid="view3d"] canvas');
    await expect(canvas).toBeVisible();

    const sofa = await pointOf(page, 'sofa_1');
    expect(sofa).not.toBeNull();
    await page.mouse.click(sofa!.x, sofa!.y);
    const line = shell.getByTestId('editor3d-selection').first();
    await expect(line).toHaveText('Sofa selected, 1800 by 800 by 750 millimetres');
    const width = shell.getByTestId('inspector-width');
    await expect(width).toHaveValue('1,800 mm');
    await serious(page, '[data-testid="inspector3d-piece"]');
    await shot('1-inspector');

    // Out of range is refused with the range, and nothing changes.
    await width.fill('7000');
    await width.press('Enter');
    await expect(shell.getByRole('alert')).toHaveText('Width must be 100 to 6,000 mm.');
    await expect(line).toHaveText('Sofa selected, 1800 by 800 by 750 millimetres');

    await width.fill('2000');
    await width.press('Enter');
    await expect(line).toHaveText('Sofa selected, 2000 by 800 by 750 millimetres');
    await expect(canvas).toHaveAttribute(
      'aria-label',
      /Sofa selected, 2000 by 800 by 750 millimetres\.$/,
    );
    await expect(shell.getByRole('alert')).toHaveCount(0);
    await shot('2-width-2000');

    // The 2D plan already has it.
    await shell.getByRole('button', { name: 'Back to plan' }).first().click();
    await expect(shell).toBeHidden();
    const marked = page.locator('polygon[data-kind="furniture"][data-selected="true"]');
    await expect(marked).toHaveAttribute('aria-label', /^Sofa.*2,000 mm by 800 mm/);
    await shot('3-2d-width-2000');

    // Back in 3D, one undo (focus off any field) puts 1800 back.
    await open3d().click();
    await expect(shell).toBeVisible();
    await expect(line).toHaveText('Sofa selected, 2000 by 800 by 750 millimetres');
    await shell.getByRole('heading', { name: 'Details' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(line).toHaveText('Sofa selected, 1800 by 800 by 750 millimetres');
    await expect(shell.getByTestId('inspector-width')).toHaveValue('1,800 mm');
    await expect(canvas).toHaveAttribute(
      'aria-label',
      /Sofa selected, 1800 by 800 by 750 millimetres\.$/,
    );
    await shot('4-undone');

    if (w >= 1024) {
      // Professional: the modelled table's width is its family parameter.
      const table = await pointOf(page, 'table_1');
      expect(table).not.toBeNull();
      await page.mouse.click(table!.x, table!.y);
      await expect(line).toHaveText('Table selected, 1200 by 600 by 750 millimetres');
      const tw = shell.getByTestId('inspector-param-overall_width');
      await tw.fill('1500');
      await tw.press('Enter');
      await expect(line).toHaveText('Table selected, 1500 by 600 by 750 millimetres');
      await expect(shell.getByTestId('inspector3d-params')).toContainText('Top thickness');
      await serious(page, '[data-testid="inspector3d-piece"]');
      await shot('5-table-params');
    }

    writeFileSync(
      `${SHOTS_P054}/${w}-record.json`,
      JSON.stringify({ width: w, console_errors: errors, failed_requests: missing }, null, 2),
    );
    // No uncaught error. The stub API has no catalogue finishes (404), so the code list is used;
    // that request is the only one allowed to fail.
    expect(crashes).toEqual([]);
    expect(missing.filter((m) => !m.endsWith('/api/v1/catalogue/finishes'))).toEqual([]);
  });
});
