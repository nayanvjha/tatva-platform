import { expect, test } from '@playwright/test';
import {
  answerQuestions,
  ask,
  chooseOption,
  closeDialog,
  expectTouchTargets,
  isPhone,
  makeDesigns,
  needsBeginner,
  openChecks,
  openHome,
  optionCards,
  reopenFromHome,
  step,
  watchModelCalls,
} from './plan-beginner-helpers';

// BF-170: the Milestone A path (`16-DEFINITION-OF-DONE.md` section 2) at 1440, 768 and 390 px
// (projects plan-beginner-desktop, -tablet and -phone). One sentence; no more than four
// questions; one to three options, none with an important issue in its facts; choose one; 3D and
// a walk into a wall that stops the walker (BF-101); one finding card; saved on this device;
// reload; reopen from "Continue my design". axe, sideways scroll and the "no AI word" check run at
// every step, and no request goes to a model route.
const SENTENCE = '3BHK on a 30 by 40 plot, two floors';
// The reader keeps a plot only when its unit is written (D-BF-0310 family), so "30 by 40" is asked
// again; these answers keep the questions to the plot and Vastu.
const ANSWERS = ['30 x 40 ft', 'No, design based on my other preferences', 'No parking after all'];

interface Hook {
  camera: () => { eye: { x: number; y: number; z: number } };
}

test.describe('The beginner journey (BF-170)', () => {
  needsBeginner();

  test('sentence, questions, options, choose, 3D walk, a finding, save, reopen', async ({
    page,
  }, info) => {
    test.setTimeout(300_000);
    const model = watchModelCalls(page);
    await openHome(page);
    await step(page, info, '01-home');

    // One sentence.
    await ask(page, SENTENCE);
    await step(page, info, '02-understood');

    // No more than four questions; focus moves to each (checked in answerQuestions).
    const asked = await answerQuestions(page, ANSWERS);
    info.annotations.push({ type: 'questions', description: asked.join(' | ') });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThanOrEqual(4);
    await step(page, info, '03-ready');
    await page.getByRole('button', { name: 'Make my designs', exact: true }).click();
    const go = page.getByRole('button', { name: 'Looks right, make my designs' });
    await expect(go).toBeVisible();
    await step(page, info, '04-confirm');
    await go.click();

    // One to three options, none with an important issue in its facts.
    const cards = await optionCards(page);
    const n = await cards.count();
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(3);
    for (let i = 0; i < n; i++) {
      const facts = await cards.nth(i).evaluate((el) => el.textContent ?? '');
      expect(facts, `design ${i + 1}: no important issue`).not.toMatch(/important issue/i);
      // BF-198 (BF-170-R2 fixed): a 3BHK on two floors has three bedrooms, not five.
      await expect(
        cards
          .nth(i)
          .getByText(/^\d+ bedrooms?$/)
          .first(),
      ).toHaveText('3 bedrooms');
      info.annotations.push({ type: `design ${i + 1}`, description: facts.replace(/\s+/g, ' ') });
    }
    await expect(
      page.getByText("Made by Tatva's layout rules (not Tatva AI)").first(),
    ).toBeVisible();
    await expectTouchTargets(page, cards.first(), 'option card');
    await step(page, info, '05-options');
    await chooseOption(page, 1);
    await step(page, info, '06-workspace');

    // The ground floor's rooms, in plan millimetres, for the walk (3D shows the ground floor).
    const ground = page.getByRole('button', { name: /^Ground floor/ });
    if (await ground.isVisible().catch(() => false)) await ground.click();
    const rooms = await page.locator('main polygon[data-kind="room"]').evaluateAll((els) =>
      els.map((e) =>
        (e.getAttribute('points') ?? '')
          .trim()
          .split(/\s+/)
          .map((pt) => pt.split(',').map(Number) as [number, number]),
      ),
    );
    expect(rooms.length).toBeGreaterThan(2);
    const inside = (x: number, y: number) =>
      rooms.some((poly) => {
        let c = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const [xi, yi] = poly[i]!;
          const [xj, yj] = poly[j]!;
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
        }
        return c;
      });

    // 3D, then walk forward into a wall (BF-101): "Zoom in" is one 500 mm step through the same
    // collision as the arrow keys. After 24 steps (12 m asked) the walker has gone less than that
    // (a wall stopped it, or it slid along one), never left the house, and ends inside a room.
    const xs = rooms.flat().map((p) => p[0]);
    const ys = rooms.flat().map((p) => p[1]);
    const house = {
      x0: Math.min(...xs) - 300,
      x1: Math.max(...xs) + 300,
      y0: Math.min(...ys) - 300,
      y1: Math.max(...ys) + 300,
    };
    // BF-198 (BF-170-R1 fixed): on a phone the floor bar sits under "See my home in 3D".
    await page.getByTestId('see-3d').click();
    await expect(page.getByTestId('view3d').locator('canvas')).toBeVisible();
    await page.waitForFunction(
      () => 'undefined' !== typeof (window as { __plan3d?: unknown }).__plan3d,
    );
    await step(page, info, '07-3d');
    await page
      .getByTestId('view3d-presets')
      .getByRole('button', { name: 'Walk through my home', exact: true })
      .click();
    const eye = () =>
      page.evaluate(() => (window as unknown as { __plan3d: Hook }).__plan3d.camera().eye);
    const start = await eye();
    expect(inside(start.x, start.z), 'the walk starts inside a room').toBe(true);
    const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });
    await zoomIn.focus();
    const trail: { x: number; z: number }[] = [];
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press('Enter');
      trail.push(await eye());
    }
    const stopped = trail.at(-1)!;
    const moved = Math.hypot(stopped.x - start.x, stopped.z - start.z);
    expect(moved, 'the walker moved').toBeGreaterThan(200);
    expect(moved, 'a wall stopped the walker').toBeLessThan(12_000 - 500);
    for (const e of trail)
      expect(
        e.x >= house.x0 && e.x <= house.x1 && e.z >= house.y0 && e.z <= house.y1,
        'the walker never leaves the house',
      ).toBe(true);
    expect(inside(stopped.x, stopped.z), 'the walker ends inside a room').toBe(true);
    await step(page, info, '08-walk-wall');
    const back = page.getByRole('button', { name: 'Back to plan', exact: true });
    if (isPhone(page) && (await back.isVisible().catch(() => false))) await back.click();
    else await page.getByTestId('back-to-2d').click();
    await expect(page.locator('svg[role="application"]')).toBeVisible();

    // One finding card: where, why it matters, what you can do, and the screening line.
    const list = await openChecks(page);
    const card = list.getByTestId('finding-card').first();
    await expect(card).toBeVisible();
    for (const label of ['Where', 'Why it matters', 'What you can do'])
      await expect(card.getByText(label, { exact: true })).toBeVisible();
    await card.getByRole('button', { name: /^Why\?/ }).click();
    await expect(card.getByRole('region')).toContainText("From Tatva's rule table");
    await step(page, info, '09-finding');
    await closeDialog(page);

    // Saved on this device; reload; reopen from "Continue my design".
    await expect(page.getByTestId('simple-workspace')).toContainText('Saved on this device only');
    const name = await page.getByRole('textbox', { name: 'Plan name' }).inputValue();
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('button', { name: 'Continue my design' })).toBeVisible();
    await step(page, info, '10-home-again');
    await reopenFromHome(page);
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('textbox', { name: 'Plan name' })).toHaveValue(name);
    await step(page, info, '11-reopened');

    expect(model, 'no request to a model route').toEqual([]);
  });

  // BF-170-R1, fixed by BF-198 (D-BF-1980): at 390 px the floor bar of a two-floor plan ("First
  // floor", "Ground floor", "Add floor", "Delete floor", "Show floor below") covered "See my home
  // in 3D". The floor bar now sits under it; a finger reaches both (Playwright's click checks
  // nothing else receives the tap).
  test('phone: a two-floor plan leaves "See my home in 3D" reachable', async ({ page }) => {
    test.skip(!isPhone(page), 'phone widths only');
    test.setTimeout(180_000);
    await openHome(page);
    await ask(page, SENTENCE);
    await answerQuestions(page, ANSWERS);
    await makeDesigns(page);
    await optionCards(page);
    await chooseOption(page, 1);
    const floors = page.getByRole('group', { name: 'Floors' });
    await expect(floors).toBeVisible();
    const see3d = await page.getByTestId('see-3d').boundingBox();
    const bar = await floors.boundingBox();
    expect(see3d && bar && see3d.y + see3d.height <= bar.y).toBe(true);
    await floors.getByRole('button', { name: /First floor/ }).click({ timeout: 5_000 });
    await floors.getByRole('button', { name: /Ground floor/ }).click({ timeout: 5_000 });
    // The tap reaches the button (no "intercepts pointer events"); opening 3D can hold the page
    // for a few seconds on a busy machine, so the click gets the default action time.
    await page.getByTestId('see-3d').click();
    await expect(page.getByTestId('view3d').locator('canvas')).toBeVisible();
  });
});
