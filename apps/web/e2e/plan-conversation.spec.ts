import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-020 walk in a real browser: the home ask box opens the conversation, as a right panel on a
// laptop (1440 by 900, project plan-conversation) and a bottom sheet on a phone (Pixel 7, project
// plan-conversation-phone, moved to peek, half and full by button). A reload restores the turns.
// It runs axe-core (MPL-2.0, D-DS-094) for serious or critical violations, checks that the word
// "AI" appears only inside the exact honesty label, and that nothing scrolls sideways. Not part of
// the default run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-conversation --project=plan-conversation-phone
// Screenshots go to the BF-020 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_CONVERSATION_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-020';
const RULE_LABEL = "Understood by Tatva's rule-based reader (not Tatva AI)";
const LABELS = [
  RULE_LABEL,
  'Suggested by Tatva AI. Check before applying',
  "From Tatva's rule table",
  "Explained by Tatva AI from Tatva's rule table",
  "Made by Tatva's layout rules (not Tatva AI)",
];

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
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

/** The same rule as `assertNoAiWord`: remove the exact labels, then no "AI" may remain. */
async function noAiWord(page: Page) {
  const text = await page.evaluate(() => document.body.innerText);
  let rest = text;
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const phone = (name: string) => name.endsWith('-phone');

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

const SENTENCE = 'A 3BHK house on a 30 by 40 feet plot, east facing, with a pooja room';

test.describe('Conversation shell (BF-020)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
  });

  test('home ask opens the conversation; replies are labelled; a reload restores the turns', async ({
    page,
  }, info) => {
    await page
      .getByRole('textbox', { name: 'Describe your home in your own words' })
      .fill(SENTENCE);
    await page.getByRole('button', { name: 'Start my design' }).click();

    const region = page.getByRole('region', { name: 'Conversation', exact: true });
    const log = page.getByRole('log', { name: 'Conversation with Tatva' });
    await expect(region).toBeVisible();
    await expect(log).toContainText(SENTENCE);
    await expect(log).toContainText('Here is what I understood', { timeout: 1_000 });
    // BF-021: the understanding card is followed by the first missing essential, as a question
    // card that takes focus.
    await expect(log.getByText(RULE_LABEL)).toHaveCount(2);
    await expect(log.getByText('You', { exact: true })).toHaveCount(1);
    await expect(log.getByText('Tatva', { exact: true })).toHaveCount(2);
    await expect(page.getByText('Your plan will appear here')).toBeVisible();
    await expect(log.getByText('How many floors would you like?', { exact: true })).toBeFocused();
    await noAiWord(page);
    await serious(page, 'conversation');

    if (phone(info.project.name)) {
      await expect(region).toHaveAttribute('data-layout', 'sheet');
      await expect(region).toHaveAttribute('data-sheet', 'half');
      await page.getByRole('button', { name: 'Show more', exact: true }).click();
      await expect(region).toHaveAttribute('data-sheet', 'full');
      await page.getByRole('button', { name: 'Show less', exact: true }).click();
      await page.getByRole('button', { name: 'Show less', exact: true }).click();
      await expect(region).toHaveAttribute('data-sheet', 'peek');
      await page.getByRole('button', { name: 'Show more', exact: true }).click();
      await expect(region).toHaveAttribute('data-sheet', 'half');
      await page.setViewportSize({ width: 375, height: 812 });
      expect(await noSidewaysScroll(page)).toBe(true);
      await shot(page, 'conversation-375.png');
      await page.getByRole('button', { name: 'Show more', exact: true }).click();
      await shot(page, 'conversation-375-full.png');
      await page.setViewportSize({ width: 412, height: 915 });
    } else {
      await expect(region).toHaveAttribute('data-layout', 'panel');
      const width = await region.evaluate((el) => el.getBoundingClientRect().width);
      expect(width).toBeGreaterThanOrEqual(380);
      expect(width).toBeLessThanOrEqual(420);
      expect(await noSidewaysScroll(page)).toBe(true);
      await shot(page, 'conversation-1440.png');
      await page.setViewportSize({ width: 1024, height: 768 });
      await expect(region).toHaveAttribute('data-layout', 'drawer');
      await shot(page, 'conversation-1024.png');
      await page.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('button', { name: 'Talk to Tatva' })).toBeVisible();
      await page.getByRole('button', { name: 'Talk to Tatva' }).click();
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    // A sentence the reader cannot use: the honest "could not understand", with examples.
    const box = page.getByRole('textbox', { name: 'Tell Tatva what you would like' });
    await box.fill('hello there');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(log).toContainText('I could not understand that yet');
    await expect(log.getByText(RULE_LABEL)).toHaveCount(3);
    await noAiWord(page);

    // Markup shows as text.
    await box.fill('<b>bold</b> 2 bathrooms');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(log).toContainText('<b>bold</b> 2 bathrooms');
    await expect(log.locator('b')).toHaveCount(0);

    // Reload: the turns come back from this device.
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await page.getByRole('button', { name: 'Continue where I left off' }).click();
    await expect(log).toContainText(SENTENCE);
    await expect(log).toContainText('I could not understand that yet');
    await expect(log.getByText(RULE_LABEL)).toHaveCount(4);
    await noAiWord(page);
    await serious(page, 'restored');
  });
});
