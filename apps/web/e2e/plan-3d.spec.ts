import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-100 walk in a real browser (projects plan-3d at 1440 by 900 and plan-3d-phone at 390 by 844
// with touch): a one-floor 3 bedroom home on a 40 by 50 ft plot is described and design A is
// chosen. "See my home in 3D" opens the 3D view "From above". Each of the five presets is chosen
// and photographed. The living room's floor is clicked at `window.__plan3d.screenPointOfRoom`
// (the read-only test hook, D-BF-1004) and "Back to 2D" shows it selected. On the phone two real
// fingers pinch (Chrome's touch input) and `window.__plan3d.camera().dist` changes; nothing scrolls
// sideways. axe-core finds no serious or critical violation with the presets showing. The WebGL
// renderer the test browser used is written to the record folder.
// Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-3d*'
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_3D_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-100';

const WALK_SHOTS =
  process.env.PLAN_3D_WALK_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-101';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}
interface Hook {
  camera: () => {
    yaw: number;
    pitch: number;
    dist: number;
    eye: { x: number; y: number; z: number };
  };
  screenPointOfRoom: (id: string) => { x: number; y: number } | null;
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.body, {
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

/** Describes the home, answers the questions and chooses design A (the BF-050 walk). */
async function chooseDesign(page: Page) {
  await page
    .getByRole('textbox', { name: 'Describe your home in your own words' })
    .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing, no vastu');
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
  const choose = page.getByRole('button', { name: 'Choose design A' });
  await expect(choose).toBeVisible({ timeout: 120_000 });
  await choose.click();
  await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
}

const camera = (page: Page) =>
  page.evaluate(() => (window as unknown as { __plan3d: Hook }).__plan3d.camera());

const presets = (page: Page) => page.getByTestId('view3d-presets');

test.describe('See my home in 3D (BF-100)', () => {
  test.skip(process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on', 'Simple mode switch is off');

  test('presets, a room picked in 3D is selected in 2D, pinch zoom', async ({ page }) => {
    test.setTimeout(240_000);
    mkdirSync(SHOTS, { recursive: true });
    const w = page.viewportSize()?.width ?? 0;
    const shot = (name: string) => page.screenshot({ path: join(SHOTS, `${w}-${name}.png`) });
    await page.goto(`${BASE}/studio/plan`);
    await chooseDesign(page);

    // The living room's id and name, from the 2D plan.
    const living = await page.locator('main [data-kind="room"]').evaluateAll((els) => {
      const el = els.find((e) => /^Living/i.test(e.getAttribute('aria-label') ?? ''));
      return el
        ? {
            id: el.getAttribute('data-id')!,
            name: (el.getAttribute('aria-label') ?? '').split(',')[0]!,
          }
        : null;
    });
    expect(living).not.toBeNull();

    // "See my home in 3D": the 3D view "From above", built from the same plan.
    await page.getByTestId('see-3d').click();
    const view = page.getByTestId('view3d');
    await expect(view.locator('canvas')).toBeVisible();
    await expect(page.getByRole('button', { name: 'From above', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.waitForFunction(
      () => 'undefined' !== typeof (window as { __plan3d?: unknown }).__plan3d,
    );
    await expect(view.locator('canvas')).toHaveAttribute(
      'aria-label',
      /^3D view of your home\. \d+ rooms\. Use the buttons to move the view\.$/,
    );
    for (const name of ['Turn left', 'Turn right', 'Zoom in', 'Zoom out', 'Reset view']) {
      const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    });
    writeFileSync(join(SHOTS, `${w}-webgl-renderer.txt`), `${renderer}\n`);
    // Nothing scrolls sideways; the presets wrap.
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(sideways).toBe(false);
    await page.waitForTimeout(600);
    await shot('above');
    await serious(page, '3D with presets');

    if (w >= 1024) {
      // Each preset in turn (an unavailable one shows its reason instead).
      for (const [id, label] of [
        ['front', 'Front'],
        ['living', 'Living room'],
        ['bedroom', 'Bedroom'],
        ['walk', 'Walk through my home'],
      ] as const) {
        const b = presets(page).getByRole('button', { name: label, exact: true });
        await b.click();
        if ((await b.getAttribute('aria-disabled')) === 'true')
          await expect(page.getByTestId('view3d-reason')).toBeVisible();
        else await expect(b).toHaveAttribute('aria-pressed', 'true');
        // BF-101: the preview note is gone; walls now stop the walker.
        if (id === 'walk') await expect(page.getByText(/do not stop you/)).toHaveCount(0);
        await page.waitForTimeout(600);
        await shot(id);
      }
      // Turn and zoom with the buttons.
      await presets(page).getByRole('button', { name: 'From above', exact: true }).click();
      await page.waitForTimeout(600);
      const before = await camera(page);
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
      await page.getByRole('button', { name: 'Turn left', exact: true }).click();
      const after = await camera(page);
      expect(after.dist).toBeLessThan(before.dist);
      expect(after.yaw).not.toBeCloseTo(before.yaw, 3);
      await page.getByRole('button', { name: 'Reset view', exact: true }).click();
      expect((await camera(page)).dist).toBeCloseTo(before.dist, 0);
    } else {
      // Two real fingers spread apart on the view: the camera moves closer.
      // A spot where the view itself is on top (not a button or the sheet).
      const c = await view.locator('canvas').evaluate((cv) => {
        const r = cv.getBoundingClientRect();
        for (let fy = 0.5; fy < 0.95; fy += 0.05)
          for (const fx of [0.5, 0.35, 0.65]) {
            const x = r.left + r.width * fx;
            const y = r.top + r.height * fy;
            const ok = [x - 70, x + 70].every((px) => document.elementFromPoint(px, y) === cv);
            if (ok) return { x, y };
          }
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      const before = (await camera(page)).dist;
      const cdp = await page.context().newCDPSession(page);
      const at = (d: number) => [
        { x: c.x - d, y: c.y, id: 0 },
        { x: c.x + d, y: c.y, id: 1 },
      ];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(30) });
      for (let i = 1; i <= 8; i++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: at(30 + i * 10),
        });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      const after = (await camera(page)).dist;
      expect(after).toBeLessThan(before);
      await shot('pinched');
      await presets(page).getByRole('button', { name: 'From above', exact: true }).click();
      await page.waitForTimeout(600);
    }

    // The living room picked in 3D is selected in 2D.
    const p = await page.evaluate(
      (id) => (window as unknown as { __plan3d: Hook }).__plan3d.screenPointOfRoom(id),
      living!.id,
    );
    expect(p).not.toBeNull();
    if (w >= 1024) await page.mouse.click(p!.x, p!.y);
    else await page.touchscreen.tap(p!.x, p!.y);
    await page.waitForTimeout(300);
    await shot('living-selected-3d');
    if (w >= 1024)
      await presets(page).getByRole('button', { name: 'Back to 2D', exact: true }).click();
    else {
      // On a phone the selected room's card raises the sheet over the plan: the menu's 2D.
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('button', { name: '2D', exact: true }).click();
    }
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    await expect(page.getByTestId('selected-thing-card').locator('h2')).toHaveText(living!.name);
    await shot('back-to-2d');
  });

  // BF-101: "Walk through my home", then the up arrow held for 3 seconds from the main door. At
  // 1.4 m a second that is about 4.2 m; the camera's eye (read through the BF-100 test hook, plan
  // millimetres) must end inside a room of the plan, never in a wall or outside, and it must stay
  // inside a room for another 3 seconds after turning a quarter turn. "Zoom in" steps (500 mm
  // each, the phone's walk button) then walk on until a wall stops the walker.
  test('walking into a wall keeps the walker inside the room (BF-101)', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`${BASE}/studio/plan`);
    await chooseDesign(page);
    const rooms = await page.locator('main polygon[data-kind="room"]').evaluateAll((els) =>
      els.map((e) => ({
        id: e.getAttribute('data-id') ?? '',
        poly: (e.getAttribute('points') ?? '')
          .trim()
          .split(/\s+/)
          .map((pt) => pt.split(',').map(Number) as [number, number]),
      })),
    );
    expect(rooms.length).toBeGreaterThan(2);
    const inside = (x: number, y: number, poly: [number, number][]) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i]!;
        const [xj, yj] = poly[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const roomAt = (e: { x: number; z: number }) =>
      rooms.find((r) => inside(e.x, e.z, r.poly))?.id ?? null;

    await page.getByTestId('see-3d').click();
    await expect(page.getByTestId('view3d').locator('canvas')).toBeVisible();
    await page.waitForFunction(
      () => 'undefined' !== typeof (window as { __plan3d?: unknown }).__plan3d,
    );
    await presets(page).getByRole('button', { name: 'Walk through my home', exact: true }).click();
    await page.waitForTimeout(600);
    await expect(page.getByText(/do not stop you/)).toHaveCount(0);
    const eyeOf = async () => {
      const c = await camera(page);
      return { x: c.eye.x, z: c.eye.z };
    };
    const start = await eyeOf();
    const startRoom = roomAt(start);
    expect(startRoom).not.toBeNull();

    await page.getByTestId('view3d').locator('canvas').focus();
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(3_000);
    await page.keyboard.up('ArrowUp');
    const end = await eyeOf();
    const moved = Math.hypot(end.x - start.x, end.z - start.z);
    expect(moved).toBeGreaterThan(200);
    expect(roomAt(end)).not.toBeNull();
    // Held against the wall: the walker is still where it stopped.
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(1_000);
    await page.keyboard.up('ArrowUp');
    const pressed = await eyeOf();
    expect(roomAt(pressed)).not.toBeNull();

    // The test browser draws in software at a low frame rate, so the hold may not reach a wall.
    // "Zoom in" (the phone's walk button) takes one 500 mm step per press through the same
    // collision: 24 presses (12 m) end against a wall, inside a room, no longer moving.
    const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });
    const trail: { x: number; z: number }[] = [];
    // Focused once and pressed with Enter (a keyboard press of the button), so a slow software
    // renderer does not stall pointer checks.
    await zoomIn.focus();
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press('Enter');
      trail.push(await eyeOf());
    }
    const stopped = trail[trail.length - 1]!;
    expect(roomAt(stopped)).not.toBeNull();
    const before = trail[trail.length - 3]!;
    expect(Math.hypot(stopped.x - before.x, stopped.z - before.z)).toBeLessThan(1);
    expect(Math.hypot(stopped.x - pressed.x, stopped.z - pressed.z)).toBeLessThan(12_000 - 500);

    // A quarter turn, then along: the walker stays inside a room.
    await page.getByTestId('view3d').locator('canvas').focus();
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(980);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(3_000);
    await page.keyboard.up('ArrowUp');
    const along = await eyeOf();
    expect(roomAt(along)).not.toBeNull();
    const w = page.viewportSize()?.width ?? 0;
    mkdirSync(WALK_SHOTS, { recursive: true });
    await page.screenshot({ path: join(WALK_SHOTS, `${w}-walk-wall.png`) });
    writeFileSync(
      join(WALK_SHOTS, `${w}-walk-eyes.json`),
      `${JSON.stringify({ start, startRoom, end, endRoom: roomAt(end), pressed, stopped, stoppedRoom: roomAt(stopped), along, alongRoom: roomAt(along) }, null, 2)}\n`,
    );
  });
});
