import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import type { PlanScene as Plan } from '@tatva/contracts';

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
    // DS-013: the Sides list replaced the side picker; the east side's Grow does the same.
    await page.getByRole('button', { name: /^Grow side \d+ \(east\)$/ }).click();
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

// DS-028 selection script in a real browser: three rooms in a row, then box selection both ways,
// Shift-click, group move, room drag, rotate, duplicate and delete, with undo after each. Every
// step's plan (read from the device store) is compared with the engine's own result for the same
// command, so the canvas and the engine must agree. Same switch as above:
//   PLAN_STUDIO_E2E=on PLAN_BEHAVIOUR=1 pnpm --filter @tatva/web exec playwright test --project=plan-behaviour
// The jsdom version runs on every check (src/components/plan-studio/canvas/selection.test.tsx).

async function stored(page: Page): Promise<Plan> {
  await page.waitForTimeout(800);
  const json = await page.evaluate(
    (id) => window.localStorage.getItem(`tatva.plans.plan.v1.${id}`),
    ID,
  );
  expect(json).not.toBeNull();
  return JSON.parse(json!) as Plan;
}

const shape = (p: Plan) => ({
  nodes: p.nodes,
  walls: p.walls,
  openings: p.openings,
  rooms: p.rooms,
});

test.describe('Plan selection and direct manipulation (DS-028)', () => {
  test.skip(!process.env.PLAN_BEHAVIOUR, 'set PLAN_BEHAVIOUR=1 (and PLAN_STUDIO_E2E=on) to run');

  test('each gesture gives the engine result and undoes in one step', async ({ page }) => {
    const design = await import('@tatva/design');
    await page.goto(`${BASE}/studio/plan?fixture=blank`, { waitUntil: 'load' });
    await expect(page.getByText('Test plan', { exact: true })).toBeVisible();
    const inspector = page.getByRole('complementary', { name: 'Inspector' });
    // Three 3 by 4 m rooms with the Room box tool.
    await page.keyboard.press('r');
    for (const x of [0, 3_000, 6_000]) await drag(page, [x, 0], [x + 3_000, 4_000]);
    await page.keyboard.press('v');
    const p0 = await stored(page);
    expect(p0.rooms).toHaveLength(3);
    const wallAtX = (x: number) =>
      p0.walls.find((w) =>
        [w.a, w.b].every((id) => p0.nodes.find((n) => n.id === id)!.x_mm === x),
      )!;
    const roomNamed = (name: string) => p0.rooms.find((r) => r.name === name)!;
    const undoTo = async (p: Plan) => {
      await page.keyboard.press('Control+z');
      expect(shape(await stored(page))).toEqual(shape(p));
    };
    const expectEngine = async (cmd: Parameters<typeof design.applyPlanCommand>[1]) => {
      expect(shape(await stored(page))).toEqual(shape(design.applyPlanCommand(p0, cmd)));
    };

    // Box selection both ways.
    await drag(page, [-500, -500], [3_200, 4_500]);
    await expect(inspector).toContainText('1 room, 4 walls');
    await drag(page, [3_500, 2_000], [2_500, 1_000]);
    await expect(inspector).toContainText('2 rooms, 1 wall');

    // Shift-click two walls and drag one: a group move.
    await click(page, 3_000, 2_000);
    const b = await at(page, 6_000, 2_000);
    await page.keyboard.down('Shift');
    await page.mouse.click(b.x, b.y);
    await page.keyboard.up('Shift');
    await expect(inspector).toContainText('2 walls');
    await drag(page, [3_000, 2_000], [3_500, 2_000]);
    const walls = [wallAtX(3_000), wallAtX(6_000)];
    await expectEngine({
      type: 'move_elements',
      node_ids: p0.nodes
        .filter((n) => walls.some((w) => w.a === n.id || w.b === n.id))
        .map((n) => n.id),
      dx_mm: 500,
      dy_mm: 0,
    });
    await undoTo(p0);

    // Drag a selected room between its neighbours.
    const roomB = roomNamed('Room 2');
    await click(page, 4_500, 2_000);
    await drag(page, [4_500, 2_000], [5_000, 2_000]);
    await expectEngine({ type: 'move_room', id: roomB.id, dx_mm: 500, dy_mm: 0 });
    await undoTo(p0);

    // Select everything and turn it a quarter right.
    await drag(page, [-500, -500], [9_500, 4_500]);
    await page.keyboard.press(']');
    const all = design.selectionFromIds(
      p0,
      [...p0.rooms, ...p0.walls].map((x) => x.id),
    );
    await expectEngine(design.rotateSelectionCommand(p0, design.analysePlan(p0), all, 1)!);
    await undoTo(p0);

    // Duplicate room A.
    await click(page, 1_500, 2_000);
    await page.keyboard.press('Control+d');
    await expectEngine(
      design.duplicateSelectionCommand(
        p0,
        design.analysePlan(p0),
        design.selectOne({ kind: 'room', id: roomNamed('Room 1').id }),
      )!,
    );
    await undoTo(p0);

    // Delete everything in one step.
    await drag(page, [-500, -500], [9_500, 4_500]);
    await page.keyboard.press('Delete');
    expect((await stored(page)).walls).toEqual([]);
    await undoTo(p0);

    // Shift-drag no longer pans; Space-drag does.
    const box = () => page.locator('svg[role="application"]').getAttribute('viewBox');
    const before = await box();
    await page.keyboard.down('Shift');
    await drag(page, [-800, -800], [-300, -300]);
    await page.keyboard.up('Shift');
    expect(await box()).toBe(before);
    await page.keyboard.down('Space');
    await drag(page, [0, 0], [1_000, 0]);
    await page.keyboard.up('Space');
    expect(await box()).not.toBe(before);
  });
});

// DS-029 in a real browser: a dimension chain, a note, the measure tool's Keep as dimension, the
// layers panel (hide and lock), the context menu by keyboard and the shortcut sheet; then a
// reload, and everything is back. Written for a person or CI to run; not run by DS-029 (the
// laptop was busy with another worktree's full check). Same switch as above:
//   PLAN_STUDIO_E2E=on PLAN_BEHAVIOUR=1 pnpm --filter @tatva/web exec playwright test --project=plan-behaviour
// The jsdom version runs on every check (src/components/plan-studio/canvas/annotate.test.tsx).
test.describe('Dimensions, notes, layers and shortcuts (DS-029)', () => {
  test.skip(!process.env.PLAN_BEHAVIOUR, 'set PLAN_BEHAVIOUR=1 (and PLAN_STUDIO_E2E=on) to run');

  test('a dimension chain, a note and layer states survive a reload', async ({ page }) => {
    await page.goto(`${BASE}/studio/plan?fixture=blank`, { waitUntil: 'load' });
    await expect(page.getByText('Test plan', { exact: true })).toBeVisible();
    // One 4 by 3 m room.
    await page.keyboard.press('r');
    await drag(page, [0, 0], [4_000, 3_000]);

    // A chain of three dimensions along the bottom: Shift on the placing clicks.
    await page.keyboard.press('l');
    await click(page, 0, 3_000);
    await page.waitForTimeout(400);
    await click(page, 1_000, 3_000);
    await page.waitForTimeout(400);
    await page.keyboard.down('Shift');
    await click(page, 500, 3_600);
    await page.waitForTimeout(400);
    await click(page, 2_500, 3_000);
    await page.keyboard.up('Shift');
    await page.waitForTimeout(400);
    await click(page, 4_000, 3_000);
    let p = await stored(page);
    expect(p.dimensions.map((d) => d.offset_mm)).toEqual([600, 600, 600]);

    // A note attached to the room: T, click, type, Enter.
    await page.keyboard.press('t');
    await click(page, 2_000, 1_500);
    await expect(page.getByText('Attach to Room 1 (moves with it)')).toBeVisible();
    await page.keyboard.type('<b>Check the beam</b>');
    await page.keyboard.press('Enter');
    await expect(page.locator('text[data-kind="annotation"]')).toHaveText('<b>Check the beam</b>');

    // Measure two points and keep it as a dimension.
    await page.keyboard.press('m');
    await click(page, 0, 0);
    await page.waitForTimeout(400);
    await click(page, 4_000, 0);
    await expect(page.getByText('4,000 mm (13 ft 1 in) at 0°').first()).toBeVisible();
    await page.getByRole('button', { name: 'Keep as dimension' }).click();

    // Hide the rooms layer and lock the walls layer.
    await page.getByRole('tab', { name: 'Layers' }).click();
    await page.locator('li[data-layer="rooms"] button').first().click();
    await page.locator('li[data-layer="walls"] button').nth(1).click();
    await expect(page.locator('polygon[data-kind="room"]')).toHaveCount(0);
    await expect(page.locator('li[data-layer="walls"] button').nth(1)).toHaveText(/Locked/);

    // The context menu by keyboard on the note, and the shortcut sheet.
    await page.keyboard.press('v');
    await page.locator('text[data-kind="annotation"]').click();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Reload: dimensions, notes and layer states are back exactly.
    p = await stored(page);
    expect(p.dimensions).toHaveLength(4);
    expect(p.annotations).toHaveLength(1);
    // The fixture page always starts a fresh plan, so reopen the stored one from the plan list.
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.getByText('Test plan, blank').first().click();
    await expect(page.locator('svg[role="application"]')).toBeVisible();
    const after = await stored(page);
    expect(after.dimensions).toEqual(p.dimensions);
    expect(after.annotations).toEqual(p.annotations);
    expect(after.layers).toEqual(p.layers);
    await expect(page.locator('polygon[data-kind="room"]')).toHaveCount(0);
  });
});

// DS-013 walk in a real browser (section 7 and the browser criterion of section 14): type a 3.6 m
// wall at 30 degrees, snap a wall end onto that angled wall, put a door on it, select the room and
// see its Sides, at 1440 by 900 and at 1024 by 768. Screenshots go to SHOTS (the record's folder
// when run for the record). Same switch as above:
//   PLAN_STUDIO_E2E=on PLAN_BEHAVIOUR=1 \
//     DS013_SHOTS=../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-013 \
//     pnpm --filter @tatva/web exec playwright test --project=plan-behaviour -g "DS-013"
// The jsdom version runs on every check (src/components/plan-studio/canvas/angled.test.tsx).
const SHOTS = process.env.DS013_SHOTS ?? 'test-results/ds-013';

test.describe('Angled walls and polygon rooms (DS-013)', () => {
  test.skip(!process.env.PLAN_BEHAVIOUR, 'set PLAN_BEHAVIOUR=1 (and PLAN_STUDIO_E2E=on) to run');

  for (const [w, h] of [
    [1440, 900],
    [1024, 768],
  ] as const) {
    test(`typed 30 degree wall, snap onto it, door on it, sides at ${w} by ${h}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${BASE}/studio/plan?fixture=blank`, { waitUntil: 'load' });
      await expect(page.getByText('Test plan', { exact: true })).toBeVisible();
      mkdirSync(SHOTS, { recursive: true });

      // A 6 by 4 m room (Room box tool), then the Wall tool from its bottom-left corner.
      await page.keyboard.press('r');
      await drag(page, [0, 0], [6_000, 4_000]);
      await page.keyboard.press('w');
      await click(page, 0, 4_000);
      const next = page.getByRole('group', { name: 'Next corner' });
      await next.getByLabel('Length').fill('3.6 m');
      await next.getByLabel('Angle').fill('30');
      await next.getByLabel('Length').press('Enter');
      await page.keyboard.press('Escape');
      let p = await stored(page);
      const tip = p.nodes.find((n) => n.x_mm === 3_118 && n.y_mm === 2_200);
      expect(tip).toBeDefined();
      await page.screenshot({ path: join(SHOTS, `typed-30-degree-wall-${w}.png`) });

      // A wall from the top edge down onto the angled wall, ending a little off it: it snaps on.
      await click(page, 2_000, 0);
      await page.waitForTimeout(400);
      const onWall = { x: Math.cos(Math.PI / 6) * 1_800, y: 4_000 - Math.sin(Math.PI / 6) * 1_800 };
      const pt = await at(page, onWall.x + 25, onWall.y + 20);
      await page.mouse.move(pt.x, pt.y);
      await expect(page.getByText(/on wall w\d+/).first()).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `snap-on-angled-wall-${w}.png`) });
      await page.mouse.click(pt.x, pt.y);
      await page.keyboard.press('Escape');

      // A door on the angled wall: the leaf stands square to the wall.
      await page.keyboard.press('d');
      await click(page, Math.cos(Math.PI / 6) * 900, 4_000 - Math.sin(Math.PI / 6) * 900);
      p = await stored(page);
      expect(p.openings).toHaveLength(1);
      await page.screenshot({ path: join(SHOTS, `door-on-angled-wall-${w}.png`) });

      // Select the four-sided room the two new walls closed off, and see its sides.
      await page.keyboard.press('v');
      await click(page, 600, 800);
      await expect(page.getByRole('list', { name: 'Sides' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Grow all sides' })).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `room-sides-${w}.png`) });
    });
  }
});

// DS-014 walk in a real browser (section 7): draw L, T and cross joins and a 30 degree corner,
// look at them closely, change a wall to glass, add a column, and read the Quantities tab, at
// 1440 by 900. Written, not run (DS-014). Same switch as above:
//   PLAN_STUDIO_E2E=on PLAN_BEHAVIOUR=1 \
//     DS014_SHOTS=../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-014 \
//     pnpm --filter @tatva/web exec playwright test --project=plan-behaviour -g "DS-014"
const SHOTS14 = process.env.DS014_SHOTS ?? 'test-results/ds-014';

test.describe('Wall faces, joins, columns and areas (DS-014)', () => {
  test.skip(!process.env.PLAN_BEHAVIOUR, 'set PLAN_BEHAVIOUR=1 (and PLAN_STUDIO_E2E=on) to run');

  test('joins, a glass wall, a column and the area definitions at 1440 by 900', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan?fixture=blank`, { waitUntil: 'load' });
    await expect(page.getByText('Test plan', { exact: true })).toBeVisible();
    mkdirSync(SHOTS14, { recursive: true });

    // A 6 by 4 m room: four L corners.
    await page.keyboard.press('r');
    await drag(page, [0, 0], [6_000, 4_000]);
    // A wall across the middle: two T joins.
    await page.keyboard.press('w');
    await click(page, 3_000, 0);
    await click(page, 3_000, 4_000);
    await page.keyboard.press('Escape');
    // A wall across that one: a cross at (3,000, 2,000).
    await click(page, 0, 2_000);
    await click(page, 6_000, 2_000);
    await page.keyboard.press('Escape');
    // A 30 degree corner off the room's top-right corner.
    await click(page, 6_000, 0);
    const next = page.getByRole('group', { name: 'Next corner' });
    await next.getByLabel('Length').fill('2 m');
    await next.getByLabel('Angle').fill('30');
    await next.getByLabel('Length').press('Enter');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: join(SHOTS14, 'joins-overview.png') });
    // Close looks (400 per cent of the default view) at the L, T, cross and 30 degree corner.
    for (const [name, x, y] of [
      ['l-corner', 0, 0],
      ['t-join', 3_000, 0],
      ['cross', 3_000, 2_000],
      ['corner-30', 6_000, 0],
    ] as const) {
      const p = await at(page, x, y);
      await page.screenshot({
        path: join(SHOTS14, `${name}.png`),
        clip: { x: p.x - 60, y: p.y - 60, width: 120, height: 120 },
        scale: 'device',
      });
    }

    // Change the left wall to glass: the type select and its one-line note.
    await page.keyboard.press('v');
    await click(page, 0, 1_000);
    await page.getByLabel('Type').selectOption('glass');
    await expect(page.getByText(/Thickness set to the Glass default/)).toBeVisible();
    await page.screenshot({ path: join(SHOTS14, 'glass-wall.png') });

    // The Column tool refuses until a size is typed, then places one.
    await page.keyboard.press('c');
    await click(page, 1_500, 1_000);
    await expect(page.getByText(/Type the column width and depth/).first()).toBeVisible();
    const size = page.getByRole('group', { name: 'Column size' });
    await size.getByLabel('Width').fill('300');
    await size.getByLabel('Depth').fill('450');
    await click(page, 1_500, 1_000);
    const plan = await stored(page);
    expect(plan.columns).toHaveLength(1);
    await page.keyboard.press('v');
    await click(page, 1_500, 1_000);
    await expect(
      page.getByText(
        'Drawn only. Tatva does not size columns or beams. A structural engineer does.',
      ),
    ).toBeVisible();
    await page.screenshot({ path: join(SHOTS14, 'column.png') });

    // The Quantities tab: carpet area with its RERA section 2(k) source, built-up as Tatva's.
    await page.getByRole('tab', { name: 'Quantities' }).click();
    await expect(page.getByText(/section 2\(k\)/).first()).toBeVisible();
    await expect(page.getByText(/Tatva definition, not a statutory term/)).toBeVisible();
    await page.screenshot({ path: join(SHOTS14, 'quantities.png'), fullPage: true });
  });
});
