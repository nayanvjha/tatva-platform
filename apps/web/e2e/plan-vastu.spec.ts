import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-193 walk in a real browser at 1280 by 800 (project plan-vastu) and 375 by 812 (project
// plan-vastu-phone): a one-floor 3 bedroom home, east facing; the Vastu question ("Yes, follow my
// Vastu preferences"); north on the compass (keyboard); the designs with their Vastu line; design
// A chosen; the checks list with the Vastu section and its cards; "Show on plan" outlines the room
// and its zone cell. axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation on the
// question, the compass, the options and the Vastu section; nothing scrolls sideways. Run with:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-vastu*'
// Screenshots go to the BF-193 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_VASTU_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-193';
const VASTU_Q =
  'Would you like us to consider traditional Indian Vastu principles while designing your home?';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.querySelector('dialog[open]') ?? document.body, {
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

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

const dialog = (page: Page) => page.locator('dialog[open]');

test.describe('Vastu in the conversation and checks (BF-193)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('question, front, compass, options, checks, Vastu card, show on plan', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const tag = info.project.name.endsWith('-phone') ? '375' : '1280';
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await page
      .getByRole('textbox', { name: 'Describe your home in your own words' })
      .fill('A 3 bedroom house on a 40 by 50 feet plot, one floor, east facing');
    await page.getByRole('button', { name: 'Start my design' }).click();

    // The Vastu question, asked once in plain words.
    const group = page.getByRole('group', { name: VASTU_Q });
    await expect(group).toBeVisible();
    for (const o of [
      'Yes, follow my Vastu preferences',
      'Consider Vastu where practical',
      'No, design based on my other preferences',
    ])
      await expect(group.getByRole('button', { name: o, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: "I'm not sure", exact: true })).toBeVisible();
    if (tag === '375') {
      // Options stack on a phone: one above the other.
      const boxes = await group
        .getByRole('button')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
      expect(new Set(boxes.map((t) => Math.round(t))).size).toBeGreaterThan(1);
    }
    await serious(page, `vastu question ${tag}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, `vastu-question-${tag}.png`);
    await group.getByRole('button', { name: 'Yes, follow my Vastu preferences' }).click();

    // North, separately from the front (the front was said: east).
    const north = page.getByRole('group', { name: 'Do you know where north is?' });
    await expect(north).toBeVisible();
    await north.getByRole('button', { name: 'Show me on a compass' }).click();
    const dial = page.getByRole('slider', { name: 'North needle' });
    await expect(dial).toBeVisible();
    const box = (await dial.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(240);
    await dial.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(dial).toHaveAttribute('aria-valuetext', 'North at 30 degrees');
    await expect(
      page.getByText('North is about 30 degrees to the right of the top of your drawing.'),
    ).toBeVisible();
    await serious(page, `compass ${tag}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, `vastu-compass-${tag}.png`);
    await page.getByRole('button', { name: 'Use this direction' }).click();
    await expect(page.getByText('Your answer: North at 30 degrees')).toBeVisible();

    // Designs: each option carries its Vastu line.
    await page.getByRole('button', { name: 'Make my designs', exact: true }).click();
    await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
    const choose = page.getByRole('button', { name: 'Choose design A' });
    await expect(choose).toBeVisible({ timeout: 120_000 });
    await serious(page, `options ${tag}`);
    await shot(page, `vastu-options-${tag}.png`);
    await choose.click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });

    // The checks: the Vastu section is apart from the building checks.
    await page.getByTestId('checks-pill').click();
    const section = dialog(page).getByTestId('vastu-section');
    await expect(section).toBeVisible();
    await expect(section.getByRole('heading', { name: 'Vastu preferences' })).toBeVisible();
    await expect(
      section.getByText('Vastu is a tradition, not a building rule. This is not a certificate.'),
    ).toBeVisible();
    const card = section.getByTestId('vastu-card').first();
    await expect(card).toBeVisible();
    await expect(card).toContainText('Tradition used: Popular practice (three preferences)');
    await expect(card).toContainText('Source:');
    await expect(section.getByRole('button', { name: 'Show me this alternative' })).toHaveCount(0);
    const text = await section.innerText();
    expect(text).not.toMatch(/\b(?:100%|compliant|guaranteed|dosh|bad luck|violation|must)\b/i);
    await section.scrollIntoViewIfNeeded();
    await serious(page, `vastu section ${tag}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, `vastu-checks-${tag}.png`);
    const show = section
      .getByTestId('vastu-card')
      .filter({ has: page.getByRole('button', { name: 'Show on plan' }) })
      .first();
    const sb = (await show.getByRole('button', { name: 'Show on plan' }).boundingBox())!;
    expect(sb.height).toBeGreaterThanOrEqual(44);
    await show.getByRole('button', { name: 'Show on plan' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId('plan-highlight')).toBeAttached();
    await expect(page.getByTestId('vastu-zones')).toBeAttached();
    await shot(page, `vastu-show-on-plan-${tag}.png`);
  });
});
