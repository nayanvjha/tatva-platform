import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-061 walk in a real browser at 1440 by 900 (project plan-simple-actions): a one-floor 3
// bedroom home on a 40 by 50 ft plot is described and design A is chosen. A bedroom is selected:
// the selected-thing card floats beside it with every room action on main. "Make bigger", "1 ft"
// shows the change preview; on a generated home the outside walls rest on the plot the person
// gave, so a change that moves one is held with its reason and Apply off (BF-071's rule; screenshot
// blocked.png). "Change shape", "Wider", "1 ft" (which tries the room's other side) gives a change
// that can be applied: Apply is one undo step, and Undo takes it back. A door's direction is
// flipped, and the kitchen is explained from Tatva's rule table. axe-core (MPL-2.0, D-DS-094)
// finds no serious or critical violation with the card open; the word "AI" appears nowhere in it.
// Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-simple-actions
// Screenshots go to the BF-061 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_SIMPLE_ACTIONS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-061';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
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

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** Describes the home, answers the questions and chooses design A (the BF-050 walk). */
async function chooseDesign(page: Page) {
  await page
    .getByRole('textbox', { name: 'Describe your home in your own words' })
    .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing, no vastu');
  await page.getByRole('button', { name: 'Start my design' }).click();
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const answers = ['One floor', 'East', 'No parking after all'];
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

const card = (page: Page) => page.getByTestId('selected-thing-card');

/** Points on the plan where each element of a kind can be clicked (not under the card). */
async function targets(page: Page, kind: 'room' | 'opening') {
  return page.locator(`main [data-kind="${kind}"]`).evaluateAll((els) => {
    const out: { x: number; y: number; id: string }[] = [];
    const plan = document.querySelector('main main') ?? document.body;
    const box = plan.getBoundingClientRect();
    for (const el of els) {
      const r = el.getBoundingClientRect();
      // The room's label sits at its centre: try points around it too.
      const points = [
        [0.5, 0.5],
        [0.5, 0.8],
        [0.25, 0.75],
        [0.75, 0.25],
        [0.2, 0.2],
      ].map(([fx, fy]) => ({ x: r.x + r.width * fx!, y: r.y + r.height * fy! }));
      for (const p of points) {
        if (p.x < box.x + 8 || p.x > box.right - 8 || p.y < box.y + 70 || p.y > box.bottom - 70)
          continue;
        if (document.elementFromPoint(p.x, p.y) === el) {
          out.push({ ...p, id: el.getAttribute('data-id') ?? '' });
          break;
        }
      }
    }
    return out;
  });
}

/** Selects the first element of a kind whose card heading matches. */
async function selectWhere(page: Page, kind: 'room' | 'opening', heading: RegExp) {
  for (const t of await targets(page, kind)) {
    await page.keyboard.press('Escape');
    await page.mouse.click(t.x, t.y);
    const c = card(page);
    if (!(await c.count())) continue;
    const h = (await c.locator('h2').innerText()).trim();
    if (heading.test(h)) return h;
  }
  return null;
}

const undoCount = (page: Page) =>
  page.evaluate(() => {
    const b = [...document.querySelectorAll('header button')].find(
      (x) => x.textContent?.trim() === 'Undo',
    ) as HTMLButtonElement | undefined;
    return b ? !b.disabled : false;
  });

async function noAiWord(c: Locator) {
  expect((await c.innerText()).match(/\bAI\b/g) ?? []).toEqual([]);
}

test.describe('Selected-thing card (BF-061)', () => {
  test.skip(process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on', 'Simple mode switch is off');

  test('room: card beside it, blocked and applied changes, Undo; door; explain', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.goto(`${BASE}/studio/plan`);
    await chooseDesign(page);

    // A bedroom: the card floats beside it, with every room action on main.
    const room = await selectWhere(page, 'room', /^Bedroom/);
    expect(room).not.toBeNull();
    const c = card(page);
    await expect(c).toHaveAttribute('data-placement', 'float');
    await expect(c).toHaveAttribute('role', 'region');
    await expect(c).toHaveAttribute('aria-label', `${room} actions`);
    for (const label of [
      'Make bigger',
      'Make smaller',
      'Change shape',
      "Change this room's finish",
      'Explain this room',
    ])
      await expect(c.getByRole('button', { name: label, exact: true })).toBeVisible();
    // Beside the room, never over it (at 1440 px there is room on one side).
    await expect(c).toHaveAttribute('data-side', /left|right/);
    for (const b of await c.getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    await noAiWord(c);
    await serious(page, 'card open');
    await shot(page, 'room-card.png');

    // Make bigger, 1 ft: the preview. A held change shows its reason with Apply off; a room that
    // is not a rectangle says so. Bedrooms first, then any room, until a change can be applied.
    const hadUndo = await undoCount(page);
    const apply = c.getByRole('button', { name: 'Apply', exact: true });
    const settled = async () => {
      await expect(c).toHaveAttribute('data-state', /preview|error/);
      return (await c.getAttribute('data-state')) === 'preview' && (await apply.isEnabled());
    };
    let blockedShot = false;
    let applied = false;
    const names = [/^Bedroom/, /^(?!Bedroom)/];
    for (const want of names) {
      for (const t of await targets(page, 'room')) {
        await page.keyboard.press('Escape');
        await page.mouse.click(t.x, t.y);
        if (!(await c.count())) continue;
        const name = (await c.locator('h2').innerText()).trim();
        if (!want.test(name)) continue;
        await c.getByRole('button', { name: 'Make bigger', exact: true }).click();
        await c.getByRole('button', { name: '1 ft', exact: true }).click();
        let ok = await settled();
        await expect(page.getByText(`You chose: make ${name} bigger by 1 ft`).last()).toBeVisible();
        if (!ok && (await c.getAttribute('data-state')) === 'preview') {
          await expect(c.getByText('Here is the change')).toBeVisible();
          await expect(c.getByTestId('preview-blocked')).toContainText('Cannot apply this change');
          if (!blockedShot) {
            await serious(page, 'blocked preview');
            await shot(page, 'blocked.png');
            blockedShot = true;
          }
          await c.getByRole('button', { name: 'Cancel', exact: true }).click();
          // "Change shape", "Wider" or "Deeper", 1 ft: one side only (the other side is tried
          // when the first is held).
          for (const way of ['Wider', 'Deeper']) {
            await c.getByRole('button', { name: 'Change shape', exact: true }).click();
            await expect(c.getByText('Rooms stay rectangular for now.')).toBeVisible();
            await c.getByRole('button', { name: way, exact: true }).click();
            await c.getByRole('button', { name: '1 ft', exact: true }).click();
            ok = await settled();
            if (ok) break;
            await c
              .getByRole('button', { name: /^(Cancel|Try again)$/ })
              .last()
              .click();
          }
        } else if (!ok) {
          await c.getByRole('button', { name: 'Try again', exact: true }).click();
        }
        if (ok) {
          await shot(page, 'preview.png');
          await apply.click();
          applied = true;
          await expect(c).toHaveAttribute('data-state', 'idle');
          await expect(page.getByText('Done. Undo takes it back.').first()).toBeAttached();
          expect(await undoCount(page)).toBe(true);
          await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
          await expect.poll(() => undoCount(page)).toBe(hadUndo);
          await shot(page, 'after-undo.png');
          break;
        }
      }
      if (applied) break;
    }
    expect(applied).toBe(true);
    expect(blockedShot).toBe(true);

    // A door: Change direction, Apply.
    const doorHeading = await selectWhere(page, 'opening', /^Door$/);
    expect(doorHeading).toBe('Door');
    await expect(c).toContainText(/(ft|in|m) wide/);
    await c.getByRole('button', { name: 'Change direction', exact: true }).click();
    await expect(c).toHaveAttribute('data-state', 'preview');
    await shot(page, 'door-preview.png');
    await c.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(c).toHaveAttribute('data-state', 'idle');
    expect(await undoCount(page)).toBe(true);

    // The kitchen, explained from the rule table.
    const kitchen = await selectWhere(page, 'room', /^Kitchen/);
    expect(kitchen).not.toBeNull();
    await c.getByRole('button', { name: 'Explain this room', exact: true }).click();
    await expect(c).toHaveAttribute('data-state', 'explain');
    await expect(c.getByText("From Tatva's rule table")).toBeVisible();
    await expect(c).toContainText(`${kitchen} measures`);
    await noAiWord(c);
    await serious(page, 'explain');
    await shot(page, 'explain.png');

    // Escape closes the card and clears the selection.
    await c.getByRole('button', { name: 'Close', exact: true }).last().focus();
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
  });
});
