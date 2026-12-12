import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';
import type { PartProposalResult, PlanScene } from '@tatva/contracts';
import { applyPlanCommands } from '@tatva/design';
import { furnishedPlan } from '../src/components/plan-studio/fixture';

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
  '../../../TATVA-AI-HOUSES-SCULTA-RESEARCH/BENCHMARK-OUTPUTS/AHS-P05.3';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}
interface Pt {
  x: number;
  y: number;
}
interface Piece {
  x_mm: number;
  y_mm: number;
  rotation_deg: number;
}
interface Hook {
  screenPointOfObject: (id: string, part?: string) => Pt | null;
  hoverMs: () => number;
  builds: () => number;
  piece: (id: string) => Piece | null;
  gizmoPoint: (handle: string, local: [number, number, number]) => Pt | null;
  screenPointOfPlan: (x: number, y: number) => Pt;
  gizmoState: () => { mode: string; dragging: boolean; axis: string | null; yaw: number };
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
    // AHS-P05.5: the walk once took over 30 s under load (three servers, parallel workers).
    test.setTimeout(120_000);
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

// AHS-P05.3: move and turn the sofa in 3D with the real handles and with typed values, see it in
// 2D, and undo it there (one history). No two visible viewport controls overlap at this width.
type W = { __plan3d: Hook };
const piece = (page: Page) =>
  page.evaluate(() => (window as unknown as W).__plan3d.piece('sofa_1')!);
const builds = (page: Page) => page.evaluate(() => (window as unknown as W).__plan3d.builds());
const gizmoAt = (page: Page, handle: string, local: [number, number, number]) =>
  page.evaluate(([h, l]) => (window as unknown as W).__plan3d.gizmoPoint(h, l), [
    handle,
    local,
  ] as const);
const planAt = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => (window as unknown as W).__plan3d.screenPointOfPlan(px, py), [
    x,
    y,
  ] as const);

/** Visible controls and notes in the 3D viewport whose boxes overlap (containers excluded). */
async function overlaps(page: Page) {
  return page.evaluate(() => {
    const area = document.querySelector('[data-region="viewport"]')!;
    const els = [...area.querySelectorAll<HTMLElement>('button, p, [role="status"]')].filter(
      (e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && !!e.offsetParent;
      },
    );
    const bad: string[] = [];
    els.forEach((a, i) =>
      els.slice(i + 1).forEach((b) => {
        if (a.contains(b) || b.contains(a)) return;
        const p = a.getBoundingClientRect();
        const q = b.getBoundingClientRect();
        if (
          p.left < q.right - 1 &&
          q.left < p.right - 1 &&
          p.top < q.bottom - 1 &&
          q.top < p.bottom - 1
        )
          bad.push(`${a.textContent?.trim().slice(0, 30)} / ${b.textContent?.trim().slice(0, 30)}`);
      }),
    );
    return bad;
  });
}

async function drag(page: Page, from: Pt, to: Pt, log?: unknown[]) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  log?.push(await page.evaluate(() => (window as unknown as W).__plan3d.gizmoState()));
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  log?.push(await page.evaluate(() => (window as unknown as W).__plan3d.gizmoState()));
  await page.mouse.up();
}

test.describe('3D editor move and turn (AHS-P05.3)', () => {
  test('drag and type a move and a turn in 3D, see it in 2D, undo it there', async ({ page }) => {
    // Software WebGL in CI is slow at 1440 wide; each pointer move draws a frame.
    test.setTimeout(120_000);
    mkdirSync(SHOTS, { recursive: true });
    const w = page.viewportSize()?.width ?? 0;
    const errors: string[] = [];
    page.on('console', (m) => {
      // A missing optional asset (a 404) is recorded, not a script error.
      if (m.type() === 'error') errors.push(m.text());
    });
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${w}-gizmo-${name}.png` });
    await page.goto(`${BASE}/studio/plan?fixture=furnished`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    const sofa2d = page.locator('polygon[data-kind="furniture"][aria-label^="Sofa"]');
    const points0 = await sofa2d.getAttribute('points');
    await page
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: '3D', exact: true })
      .click();
    await page.waitForFunction(() => !!(window as unknown as { __plan3d?: Hook }).__plan3d?.builds);
    const canvas = page.locator('[data-testid="view3d"] canvas');
    await expect(canvas).toBeVisible();
    const sofa = await pointOf(page, 'sofa_1');
    await page.mouse.click(sofa!.x, sofa!.y);
    await expect(page.getByTestId('editor3d-selection').first()).toHaveText(/^Sofa selected/);

    // Nothing in the viewport overlaps (P05.2 open item), with the View menu closed.
    expect(await overlaps(page)).toEqual([]);
    await shot('1-toolbar');

    // Move: a real drag on the plan-x handle, released once.
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    const start = await piece(page);
    const builds0 = await builds(page);
    await page.waitForFunction(
      () => !!(window as unknown as W).__plan3d.gizmoPoint('X', [0.3, 0, 0]),
    );
    const handle = (await gizmoAt(page, 'X', [0.3, 0, 0]))!;
    const a = await planAt(page, 7000, 2000);
    const b = await planAt(page, 6600, 2000);
    await shot('2-move-handles');
    await drag(page, handle, { x: handle.x + (b.x - a.x), y: handle.y + (b.y - a.y) });
    await page.waitForFunction(
      (x0) => (window as unknown as { __plan3d: Hook }).__plan3d.piece('sofa_1')!.x_mm !== x0,
      start.x_mm,
    );
    const dragged = await piece(page);
    expect(dragged.x_mm).toBeLessThan(start.x_mm);
    expect(dragged.y_mm).toBe(start.y_mm);
    // Twelve pointer moves, one release: one rebuild.
    expect(await builds(page)).toBe(builds0 + 1);
    await expect(page.getByTestId('view3d-edit-status')).toHaveText(/^Sofa moved \d+ mm left\.$/);

    // Undo on the 3D view (the same history as 2D) puts it back.
    await canvas.focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => piece(page).then((p) => p.x_mm)).toBe(start.x_mm);

    // Typed: G, 500, Enter moves it exactly 500 mm right.
    await canvas.focus();
    await page.keyboard.type('g500');
    await expect(page.getByTestId('view3d-edit-status')).toHaveText(/^Move along plan X: 500 mm/);
    await page.keyboard.press('Enter');
    await expect.poll(() => piece(page).then((p) => p.x_mm)).toBe(start.x_mm + 500);
    await shot('3-typed-move');

    // Turn: a real drag on the turning ring, quarter turns only.
    await page.getByRole('button', { name: 'Turn', exact: true }).click();
    await page.waitForFunction(
      () => !!(window as unknown as W).__plan3d.gizmoPoint('Y', [0.5, 0, 0]),
    );
    const ring = (await gizmoAt(page, 'Y', [0.5, 0, 0]))!;
    await shot('4-turn-ring');
    // Drag across the ring in small steps and let go once the handles show one quarter turn
    // (TransformControls turns by the drag across the screen; far enough wraps a full turn).
    const turnLog: unknown[] = [];
    await page.mouse.move(ring.x, ring.y);
    await page.mouse.down();
    for (let i = 1; i <= 60; i++) {
      await page.mouse.move(ring.x - i * 8, ring.y);
      const g = await page.evaluate(() => (window as unknown as W).__plan3d.gizmoState());
      turnLog.push(g);
      if (Math.abs(Math.round(g.yaw / (Math.PI / 2))) === 1) break;
    }
    await page.mouse.up();
    await expect.poll(() => piece(page).then((p) => p.rotation_deg)).not.toBe(0);
    const turned = await piece(page);
    expect([90, 270]).toContain(turned.rotation_deg);
    expect(await overlaps(page)).toEqual([]);
    await shot('5-turned');

    // In 2D the sofa shows where 3D left it; two undos in 2D put it back.
    await page
      .getByTestId('editor3d-shell')
      .getByRole('button', { name: 'Back to plan' })
      .first()
      .click();
    await expect(page.getByTestId('editor3d-shell')).toBeHidden();
    await expect(sofa2d).not.toHaveAttribute('points', points0!);
    await shot('6-in-2d');
    await page.locator('body').press('ControlOrMeta+z');
    await page.locator('body').press('ControlOrMeta+z');
    await expect(sofa2d).toHaveAttribute('points', points0!);

    writeFileSync(
      `${SHOTS}/${w}-gizmo-record.json`,
      JSON.stringify(
        {
          width: w,
          start,
          dragged,
          turned,
          turn_drag: turnLog,
          builds_before_drag: builds0,
          console_errors: errors,
        },
        null,
        2,
      ),
    );
    expect(errors.filter((e) => !e.startsWith('Failed to load resource'))).toEqual([]);
  });
});

// AHS-P05.5: measure and clearances in a real browser, same server and widths, on the
// `clearance` fixture (the furnished plan with a real sofa, which needs a walking path in front).
// Measure (the toolbar button, M on the view) between the table and the sofa: the length reads
// "... mm, measured in 3D" and equals the view's own measurement. Escape ends measuring. With the
// path clear there is no warning; the sofa typed 1,300 mm towards the far wall (G, Y, 1300, Enter)
// shows one clearance tag with the engine's numbers. Pressing the tag selects the sofa and shows
// its finding in Details; Undo on the 3D toolbar puts the sofa back and the tag goes. Screenshots
// go to the AHS-P05.5 record folder.
const SHOTS_P055 =
  process.env.PLAN_3D_MEASURE_OUT ??
  '../../../TATVA-AI-HOUSES-SCULTA-RESEARCH/BENCHMARK-OUTPUTS/AHS-P05.5';

interface MeasureHook {
  measured: () => number | null;
  overlay: () => { zones: number; tags: number };
  piece: (id: string) => Piece | null;
}
const m3d = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as { __plan3d: MeasureHook }).__plan3d;
    return { measured: h.measured(), overlay: h.overlay(), sofa: h.piece('sofa_1') };
  });

test.describe('3D editor measure and clearances (AHS-P05.5)', () => {
  test('measure between two pieces; move one too close and see the clearance warning', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    mkdirSync(SHOTS_P055, { recursive: true });
    const w = page.viewportSize()?.width ?? 0;
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    const shot = (name: string) => page.screenshot({ path: `${SHOTS_P055}/${w}-${name}.png` });
    await page.goto(`${BASE}/studio/plan?fixture=clearance`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    await page
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: '3D', exact: true })
      .click();
    await page.waitForFunction(
      () => !!(window as unknown as { __plan3d?: MeasureHook }).__plan3d?.measured,
    );
    const canvas = page.locator('[data-testid="view3d"] canvas');
    await expect(canvas).toBeVisible();
    const top = page.getByTestId('view3d-top');
    await expect(top.getByRole('button', { name: 'Undo' })).toBeDisabled();

    // Measure: the toolbar button, then a real click on the table and one on the sofa.
    const measure = top.getByRole('button', { name: 'Measure', exact: true });
    await measure.click();
    await expect(measure).toHaveAttribute('aria-pressed', 'true');
    const table = await pointOf(page, 'table_1');
    const sofa = await pointOf(page, 'sofa_1');
    await page.mouse.click(table!.x, table!.y);
    await page.mouse.click(sofa!.x, sofa!.y);
    const readout = page.getByTestId('view3d-measure');
    await expect(readout).toHaveText(/^[\d,]+ mm, measured in 3D$/);
    const first = await m3d(page);
    expect(first.measured).not.toBeNull();
    // Table centre at x 2,500 and sofa centre at x 7,000 (plan mm): the points are on their tops.
    expect(first.measured!).toBeGreaterThan(3_000);
    expect(first.measured!).toBeLessThan(6_000);
    const words = `${first.measured!.toLocaleString('en-IN')} mm, measured in 3D`;
    await expect(readout).toHaveText(words);
    await expect(page.getByTestId('view3d-live')).toHaveText(words);
    await shot('1-measured');
    await canvas.focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(measure).toHaveAttribute('aria-pressed', 'false');
    await expect(readout).toHaveCount(0);

    // The path in front of the sofa is clear: no warning. Professional shows the zones.
    const tags = page.getByTestId('clearance-tag');
    await expect(tags).toHaveCount(0);
    const zones = top.getByRole('button', { name: 'Clearances', exact: true });
    await zones.click();
    await expect(zones).toHaveAttribute('aria-pressed', 'true');
    expect((await m3d(page)).overlay).toEqual({ zones: 1, tags: 0 });

    // Move the sofa 1,300 mm towards the far wall: G, Y, 1300, Enter.
    await page.mouse.click(sofa!.x, sofa!.y);
    await expect(page.getByTestId('editor3d-selection').first()).toHaveText(/^Sofa selected/);
    await canvas.focus();
    await page.keyboard.type('gy1300');
    await page.keyboard.press('Enter');
    await expect.poll(() => m3d(page).then((r) => r.sofa!.y_mm)).toBe(3_300);
    await expect(tags).toHaveCount(1);
    const tag = tags.first();
    await expect(tag).toBeVisible();
    await expect(tag).toHaveText(/^[\d,]+ mm clear, needs [\d,]+ mm$/);
    await expect(tag.locator('svg')).toHaveCount(1);
    expect((await m3d(page)).overlay).toEqual({ zones: 1, tags: 1 });
    await shot('2-warning');
    await serious(page, '[data-testid="clearance-tags"]');
    await serious(page, '[data-testid="view3d-top"]');

    // The tag (keyboard, as a person without a mouse would) selects the sofa and shows its finding.
    await top.getByRole('button', { name: 'Select', exact: true }).click();
    await page.mouse.click(table!.x, table!.y);
    await expect(page.getByTestId('editor3d-selection').first()).toHaveText(/^Table selected/);
    await tag.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('editor3d-selection').first()).toHaveText(/^Sofa selected/);
    await expect(page.getByTestId('inspector3d-checks')).toContainText('Not enough walking space');
    await shot('3-finding');

    // Undo on the 3D toolbar: the sofa goes back and the warning with it.
    await top.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => m3d(page).then((r) => r.sofa!.y_mm)).toBe(2_000);
    await expect(tags).toHaveCount(0);
    await expect(top.getByRole('button', { name: 'Redo' })).toBeEnabled();
    await shot('4-undone');

    writeFileSync(
      `${SHOTS_P055}/${w}-record.json`,
      JSON.stringify({ width: w, measured_mm: first.measured, console_errors: errors }, null, 2),
    );
    expect(errors.filter((e) => !e.startsWith('Failed to load resource'))).toEqual([]);
  });
});

// AHS-P05.7: the materials panel. In 3D, a floor finish by keyboard (Enter on a swatch) and a finish
// for the whole modelled table by mouse; each shows at once in the panel's schedule rows, then in
// 2D under Quantities, By room, Finish schedule (rooms and the furniture section). Back in 3D, one
// undo takes back the table and a second the floor (one undo step each).
const SHOTS_P057 =
  process.env.PLAN_3D_MATERIALS_OUT ??
  '../../../TATVA-AI-HOUSES-SCULTA-RESEARCH/BENCHMARK-OUTPUTS/AHS-P05.7';

test.describe('3D editor materials panel (AHS-P05.7)', () => {
  test('assign a floor and a piece finish in 3D, see them in the schedule and in 2D, undo', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    mkdirSync(SHOTS_P057, { recursive: true });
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
    const shot = (name: string) =>
      page.screenshot({ path: `${SHOTS_P057}/${w}-materials-${name}.png` });
    await page.goto(`${BASE}/studio/plan?fixture=furnished`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    const open3d = () =>
      page.getByRole('group', { name: 'View' }).getByRole('button', { name: '3D', exact: true });
    await open3d().click();
    const shell = page.getByTestId('editor3d-shell');
    await expect(shell).toBeVisible();
    await page.waitForFunction(
      () => !!(window as unknown as { __plan3d?: Hook }).__plan3d?.screenPointOfPlan,
    );
    const line = shell.getByTestId('editor3d-selection').first();
    const panel = shell.getByTestId('materials-panel');
    const scheduleRows = panel.getByTestId('materials-schedule').locator('tbody tr');

    // 1. The Dining floor, away from every piece; the floor place is chosen first.
    const floorAt = await planAt(page, 800, 800);
    await page.mouse.click(floorAt.x, floorAt.y);
    await expect(line).toHaveText('Dining selected');
    await expect(panel.getByTestId('material-target-floor').locator('input')).toBeChecked();
    await expect(panel.getByTestId('swatch-kota-stone')).toContainText('Colour sample');
    const floorBefore = (await scheduleRows.first().textContent()) ?? '';
    expect(floorBefore).not.toContain('Kota stone');
    // Keyboard: focus the swatch, Enter.
    await panel.getByTestId('swatch-kota-stone').focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByTestId('materials-status')).toHaveText(
      'Floor: Kota stone. Undo puts it back.',
    );
    await expect(scheduleRows.first()).toContainText('Kota stone');
    await expect(panel.getByTestId('swatch-kota-stone')).toHaveAttribute('aria-pressed', 'true');
    await serious(page, '[data-testid="materials-panel"]');
    await shot('1-floor-kota-stone');

    // 2. The modelled table as a whole: every part row takes the finish, in one step.
    const table = await pointOf(page, 'table_1');
    expect(table).not.toBeNull();
    await page.mouse.click(table!.x, table!.y);
    await expect(line).toHaveText(/^Table selected/);
    await expect(panel.getByTestId('material-target-piece').locator('input')).toBeChecked();
    const partRows = await scheduleRows.count();
    expect(partRows).toBeGreaterThan(1);
    const tableBefore = await scheduleRows.allTextContents();
    await panel.getByTestId('swatch-oak-natural').click();
    await expect(panel.getByTestId('materials-status')).toHaveText(
      'Whole piece: Natural oak laminate. Undo puts it back.',
    );
    for (let i = 0; i < partRows; i += 1)
      await expect(scheduleRows.nth(i)).toContainText('Natural oak laminate');
    await serious(page, '[data-testid="materials-panel"]');
    await shot('2-table-oak');

    // 3. The 2D plan's finish schedule has both.
    await shell.getByRole('button', { name: 'Back to plan' }).first().click();
    await expect(shell).toBeHidden();
    const quantities = page.getByRole('tab', { name: 'Quantities' });
    // At narrower widths the tabs sit in the left drawer.
    if (!(await quantities.isVisible()))
      await page.getByRole('button', { name: 'Assistant and checks panel' }).click();
    await quantities.click();
    await page.getByRole('button', { name: 'By room' }).click();
    const boq = page.getByTestId('boq-view');
    await boq.getByRole('tab', { name: 'Finish schedule' }).click();
    const diningFloor = boq
      .getByRole('table', { name: 'Finish schedule' })
      .locator('tr', { hasText: 'Dining' })
      .filter({ hasText: 'Floor' });
    await expect(diningFloor).toContainText('Kota stone');
    const furniture = boq.getByTestId('furniture-finish-table').locator('tbody tr');
    await expect(furniture).toHaveCount(partRows);
    for (let i = 0; i < partRows; i += 1)
      await expect(furniture.nth(i)).toContainText('Natural oak laminate');
    // Scroll the drawer only up and down, so the page is not pushed sideways for the picture.
    await furniture.first().evaluate((e) => {
      e.scrollIntoView({ block: 'center', inline: 'start' });
      window.scrollTo(0, window.scrollY);
    });
    await shot('3-2d-finish-schedule');

    // 4. Back in 3D, one undo takes back the table, a second the floor.
    await open3d().click();
    await expect(shell).toBeVisible();
    await expect(line).toHaveText(/^Table selected/);
    await shell.getByRole('heading', { name: 'Details' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(scheduleRows).toHaveText(tableBefore);
    await page.keyboard.press('ControlOrMeta+z');
    const floorAgain = await planAt(page, 800, 800);
    await page.mouse.click(floorAgain.x, floorAgain.y);
    await expect(line).toHaveText('Dining selected');
    await expect(scheduleRows.first()).toHaveText(floorBefore);
    await shot('4-undone');

    writeFileSync(
      `${SHOTS_P057}/${w}-materials-record.json`,
      JSON.stringify({ width: w, console_errors: errors, failed_requests: missing }, null, 2),
    );
    expect(crashes).toEqual([]);
    expect(missing.filter((m) => !m.endsWith('/api/v1/catalogue/finishes'))).toEqual([]);
  });
});

// AHS-P05.9: the Tatva AI panel on an account plan (web sign-in is on at this server; fixture
// pages never read it), opened by `?plan=` with the account API answered in the browser
// (page.route; the stand-in Tatva AI answer is a fixed proposal built by the same engine). Select the
// table in 3D, ask for a wider table, see the change in words and in the 3D preview with nothing
// saved, accept it (one approve with an Idempotency-Key, no second version from the editor), see
// it in 2D, undo it in 3D, and see the undo saved as the next version through the normal path.
const SHOTS_P059 =
  process.env.PLAN_3D_EDITOR_OUT ??
  '../../../TATVA-AI-HOUSES-SCULTA-RESEARCH/BENCHMARK-OUTPUTS/AHS-P05.9';
const AI_USER = '22222222-2222-4222-8222-222222222222';
const AI_PLAN = '44444444-4444-4444-8444-444444444444';
const AI_PID = '55555555-5555-4555-8555-555555555555';
const AI_NOW = '2026-12-12T10:00:00.000Z';

interface AiStub {
  version: number;
  scene: PlanScene;
  proposals: { body: unknown; key: string | null }[];
  approvals: { body: unknown; key: string | null }[];
  puts: number[];
  /** Reads of the account plan (accept reads it again only when the editor refused the step). */
  gets: number;
}

async function stubAccount(page: Page): Promise<AiStub> {
  const start = furnishedPlan();
  const s: AiStub = {
    version: 1,
    scene: start,
    proposals: [],
    approvals: [],
    puts: [],
    gets: 0,
  };
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const detail = () => ({
    id: AI_PLAN,
    title: 'Home',
    current_version: s.version,
    status: 'user_edited',
    errors: 0,
    warnings: 0,
    updated_at: AI_NOW,
    project_id: null,
    scene: s.scene,
    findings: [],
    ladder: [],
  });
  const table = start.furniture.find((f) => f.id === 'table_1')!;
  const wider = applyPlanCommands(start, [
    {
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { ...table.part_spec!.params, overall_width: 1500 },
    },
  ]);
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const method = req.method();
    if (path === '/auth/web/status') return json(route, 200, { enabled: true });
    if (path === '/me')
      return json(route, 200, {
        id: AI_USER,
        name: null,
        phone_last2: '10',
        email: null,
        email_verified: false,
        email_pending: false,
        locale: 'en-IN',
        roles: ['homeowner'],
        active_role: 'homeowner',
        status: 'active',
        push_quiet_hours: false,
        contact_warning_seen: false,
        consent: { required: false, reason: null, notice_ids: [] },
        onboarding: {
          name_done: true,
          role_done: true,
          homeowner_done: true,
          professional_step: null,
          professional_done: null,
        },
        suspension: null,
        deletion: null,
        professional: null,
        created_at: AI_NOW,
      });
    if (path === `/plans/${AI_PLAN}/parts/proposals` && method === 'POST') {
      s.proposals.push({ body: req.postDataJSON(), key: req.headers()['idempotency-key'] ?? null });
      const answer: PartProposalResult = {
        kind: 'proposal',
        proposal: {
          proposal_id: AI_PID,
          plan_id: AI_PLAN,
          base_version: s.version,
          object_id: 'table_1',
          spec: wider.furniture.find((f) => f.id === 'table_1')!.part_spec!,
          spec_hash: 'a'.repeat(64),
          diff: [],
          missing: [],
          expires_at: '2030-01-01T00:00:00.000Z',
        },
        summary: 'Table wider.',
        checks: {
          status: 'incomplete',
          checks_version: 'part-checks@1',
          pieces: [{ object_id: 'table_1', status: 'incomplete', layers: [1, 3] }],
          findings: [],
        },
        repairs: 0,
      };
      return json(route, 201, answer);
    }
    if (path === `/plans/${AI_PLAN}/parts/proposals/${AI_PID}/approve` && method === 'POST') {
      s.approvals.push({ body: req.postDataJSON(), key: req.headers()['idempotency-key'] ?? null });
      s.version += 1;
      s.scene = wider;
      return json(route, 200, {
        version: s.version,
        validation_record_ids: [],
        diff: [],
        piece: null,
      });
    }
    if (path === `/plans/${AI_PLAN}/locks` && method === 'GET')
      return json(route, 200, { items: [] });
    if (path === `/plans/${AI_PLAN}` && method === 'PUT') {
      const body = req.postDataJSON() as { base_version: number; scene: PlanScene };
      s.puts.push(body.base_version);
      s.version += 1;
      s.scene = body.scene;
      return json(route, 200, detail());
    }
    if (path === `/plans/${AI_PLAN}` && method === 'GET') {
      s.gets += 1;
      return json(route, 200, detail());
    }
    return route.fallback();
  });
  // The first-sign-in "move your designs" question was already answered on this browser.
  await page.addInitScript((user) => {
    localStorage.setItem('tatva.plans.move-asked.v1', JSON.stringify([user]));
  }, AI_USER);
  return s;
}

test.describe('3D editor Tatva AI panel (AHS-P05.9)', () => {
  test('ask for a change, see the preview, accept it, see it in 2D, undo', async ({ page }) => {
    test.setTimeout(120_000);
    mkdirSync(SHOTS_P059, { recursive: true });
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
    const shot = (name: string) => page.screenshot({ path: `${SHOTS_P059}/${w}-${name}.png` });
    const s = await stubAccount(page);
    // The account plan opens from its address (`?plan=`), as from the home projects page.
    await page.goto(`${BASE}/studio/plan?plan=${AI_PLAN}`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    const open3d = () =>
      page.getByRole('group', { name: 'View' }).getByRole('button', { name: '3D', exact: true });
    await open3d().click();
    const shell = page.getByTestId('editor3d-shell');
    // The first 3D build of an opened account plan can pass 5 s with three widths in parallel.
    await expect(shell).toBeVisible({ timeout: 30_000 });
    await page.waitForFunction(
      () => !!(window as unknown as { __plan3d?: Hook }).__plan3d?.screenPointOfObject,
    );
    const table = await pointOf(page, 'table_1');
    expect(table).not.toBeNull();
    await page.mouse.click(table!.x, table!.y);
    const line = shell.getByTestId('editor3d-selection').first();
    await expect(line).toHaveText('Table selected, 1200 by 600 by 750 millimetres');

    // The panel: the column (1440), the dock tab (1024) or the "Ask Tatva AI" sheet (768).
    const openPanel = async () => {
      if (w < 1024)
        await shell.getByRole('button', { name: 'Ask Tatva AI', exact: true }).first().click();
      else if (w < 1440) await shell.getByRole('tab', { name: 'Tatva AI' }).click();
    };
    await openPanel();
    // At 768 the sheet closes with its own button (Escape in the view would also clear the pick).
    const closeSheet = () =>
      page.getByRole('dialog', { name: 'Tatva AI' }).getByRole('button', { name: 'Close' }).click();
    const panel = page.getByTestId('assist3d');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('assist3d-piece')).toHaveText('For: Table');
    await panel.getByRole('textbox', { name: 'Your change' }).fill('Make the table 1500 mm wide');
    await panel.getByRole('button', { name: 'Ask Tatva AI' }).click();

    // The proposal: the change from code, the checks with words, and a preview in 3D.
    const proposal = panel.getByTestId('assist3d-proposal');
    await expect(proposal).toBeVisible();
    await expect(proposal.getByTestId('assist3d-lines')).toHaveText(
      'Table length 1200 mm to 1500 mm',
    );
    await expect(proposal.getByTestId('assist3d-checks')).toContainText('Checked on the plan.');
    await expect(shell.getByTestId('assist3d-hud')).toHaveText(
      'The 3D view shows this change as a preview. Nothing has changed yet.',
    );
    expect(s.proposals).toHaveLength(1);
    expect(s.proposals[0]!.body).toEqual({
      base_version: 1,
      object_id: 'table_1',
      message: 'Make the table 1500 mm wide',
    });
    expect(s.proposals[0]!.key).toBeTruthy();
    // Nothing saved and nothing applied yet: the details still say 1200.
    expect(s.approvals).toHaveLength(0);
    expect(s.puts).toHaveLength(0);
    await expect(line).toHaveText('Table selected, 1200 by 600 by 750 millimetres');
    await serious(page, '[data-testid="assist3d"]');
    await shot('1-proposal');
    if (w < 1024) {
      // The sheet closes to show the preview; the proposal is still there when it opens again.
      await closeSheet();
      await expect(panel).toBeHidden();
      await shot('2-preview');
      await openPanel();
      await expect(proposal).toBeVisible();
    } else await shot('2-preview');

    // Accept: one approve with its Idempotency-Key; the editor sends no second version.
    const getsBefore = s.gets;
    await proposal.getByRole('button', { name: 'Accept change' }).click();
    await expect(panel.getByTestId('assist3d-done')).toContainText('Change accepted');
    await expect(page.getByTestId('undo-toast')).toContainText('Changed: Table length');
    expect(s.approvals).toEqual([{ body: { base_version: 1 }, key: `accept-${AI_PID}` }]);
    if (w < 1024) await closeSheet();
    await expect(line).toHaveText('Table selected, 1500 by 600 by 750 millimetres');
    // The editor ran the same command as one undo step (no reload of the server's scene).
    expect(s.gets).toBe(getsBefore);
    await expect(shell.getByTestId('assist3d-hud')).toHaveCount(0);
    await shot('3-accepted');

    // The 2D plan has it.
    await shell.getByRole('button', { name: 'Back to plan' }).first().click();
    await expect(shell).toBeHidden();
    const marked = page.locator('polygon[data-kind="furniture"][data-selected="true"]');
    await expect(marked).toHaveAttribute('aria-label', /^Table.*1,500 mm by 600 mm/);
    await shot('4-2d');
    expect(s.puts).toHaveLength(0);

    // Back in 3D, one undo puts 1200 back, saved as the next version through the normal path.
    await open3d().click();
    await expect(shell).toBeVisible();
    await shell.getByRole('heading', { name: 'Details' }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(line).toHaveText('Table selected, 1200 by 600 by 750 millimetres');
    await expect.poll(() => s.puts, { timeout: 30_000 }).toEqual([2]);
    await shot('5-undone');

    writeFileSync(
      `${SHOTS_P059}/${w}-record.json`,
      JSON.stringify(
        {
          width: w,
          proposals: s.proposals.length,
          approvals: s.approvals,
          puts: s.puts,
          console_errors: errors,
          failed_requests: missing,
        },
        null,
        2,
      ),
    );
    expect(crashes).toEqual([]);
    expect(errors.filter((e) => !e.startsWith('Failed to load resource'))).toEqual([]);
  });
});
