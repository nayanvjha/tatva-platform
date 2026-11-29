import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-021 walk in a real browser: the requirement conversation for scripts 1, 5 and 6, as a right
// panel on a laptop (1440 by 900, project plan-requirements) and a bottom sheet on a phone
// (Pixel 7, project plan-requirements-phone). The first sentence shows "Here is what I
// understood", then one question card at a time; a reload resumes at the same question; after the
// answers "Make my designs" leads to the confirm step. It runs axe-core (MPL-2.0, D-DS-094) for
// serious or critical violations and checks that the word "AI" appears only inside the exact
// honesty labels. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-requirements --project=plan-requirements-phone
// Screenshots go to the BF-021 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_REQUIREMENTS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-021';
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

const PLOT_Q = 'How big is your plot? Tell me the width and the depth, for example 30 by 40 feet.';
const FLOORS_Q = 'How many floors would you like?';
const FACING_Q = 'Which way does the front of your house face?';
// BF-193: the Vastu and north questions.
const VASTU_Q =
  'Would you like us to consider traditional Indian Vastu principles while designing your home?';
const NORTH_Q = 'Do you know where north is?';

const SCRIPTS = [
  {
    n: 1,
    sentence: 'I want a beautiful 3BHK house for my family',
    steps: [
      [PLOT_Q, '30 x 40 ft'],
      [FLOORS_Q, 'Two floors (ground and first)'],
      [VASTU_Q, 'No, design based on my other preferences'],
    ],
  },
  {
    n: 5,
    sentence: 'Teen kamre ka ghar chahiye, ek pooja room bhi',
    steps: [
      [PLOT_Q, '30 x 50 ft'],
      [FLOORS_Q, 'One floor'],
      [VASTU_Q, 'No, design based on my other preferences'],
    ],
  },
  {
    n: 6,
    sentence: '3BHK on 1200 sq ft plot as per vastu',
    steps: [
      [
        'You said your plot is 1,200 sq ft. How wide is it at the front, and how deep?',
        '30 x 40 ft',
      ],
      [FLOORS_Q, 'Two floors (ground and first)'],
      [FACING_Q, 'East'],
      [NORTH_Q, 'Use my front direction'],
    ],
  },
] as const;

test.describe('Requirement conversation (BF-021)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
  });

  for (const script of SCRIPTS) {
    test(`script ${script.n}: "${script.sentence}"`, async ({ page }, info) => {
      await page
        .getByRole('textbox', { name: 'Describe your home in your own words' })
        .fill(script.sentence);
      await page.getByRole('button', { name: 'Start my design' }).click();

      const region = page.getByRole('region', { name: 'Conversation', exact: true });
      const log = page.getByRole('log', { name: 'Conversation with Tatva' });
      await expect(region).toBeVisible();
      await expect(log).toContainText(script.sentence);
      await expect(log).toContainText('Here is what I understood');
      await expect(log.getByText('You said').first()).toBeVisible();
      if (phone(info.project.name)) await expect(region).toHaveAttribute('data-sheet', 'half');

      for (const [i, [question, answer]] of script.steps.entries()) {
        const q = log.getByText(question, { exact: true });
        await expect(q).toBeVisible();
        await expect(q).toBeFocused();
        const options = page.getByRole('group', { name: question });
        await expect(options).toBeVisible();
        await expect(page.getByRole('button', { name: "I'm not sure" })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Type my answer' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Make my designs' })).toHaveCount(0);

        if (i === 0) {
          await noAiWord(page);
          await serious(page, `script ${script.n} first question`);
          expect(await noSidewaysScroll(page)).toBe(true);
          if (script.n === 1) {
            if (phone(info.project.name)) {
              await page.setViewportSize({ width: 375, height: 812 });
              expect(await noSidewaysScroll(page)).toBe(true);
              // Four options fit in two rows, each at least 44 px tall.
              const boxes = await options
                .getByRole('button')
                .evaluateAll((els) =>
                  els.map((e) => e.getBoundingClientRect()).map((r) => ({ h: r.height, y: r.top })),
                );
              expect(boxes).toHaveLength(4);
              for (const b of boxes) expect(b.h).toBeGreaterThanOrEqual(44);
              expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(2);
              await page.getByRole('button', { name: "I'm not sure" }).scrollIntoViewIfNeeded();
              await shot(page, 'question-375-half.png');
              await page.getByRole('button', { name: 'Show more', exact: true }).click();
              await page.getByRole('button', { name: 'Type my answer' }).scrollIntoViewIfNeeded();
              await shot(page, 'question-375.png');
              await log.getByText('Here is what I understood').first().scrollIntoViewIfNeeded();
              await shot(page, 'understanding-375.png');
              await page.getByRole('button', { name: 'Show less', exact: true }).click();
              await page.setViewportSize({ width: 412, height: 915 });
            } else {
              await shot(page, 'question-1440.png');
              await log.getByText('Here is what I understood').first().scrollIntoViewIfNeeded();
              await shot(page, 'understanding-1440.png');
            }
          }
          // A reload resumes at the same question.
          await page.reload({ waitUntil: 'load' });
          await page.getByRole('button', { name: 'Continue my design' }).click();
          await page.getByRole('button', { name: 'Continue where I left off' }).click();
          await expect(page.getByRole('group', { name: question })).toBeVisible();
        }
        await page.getByRole('button', { name: answer, exact: true }).click();
        await expect(log).toContainText(`Your answer: ${answer}`);
      }

      await expect(log).toContainText(
        'I have what I need to start. You can change anything before I make your designs.',
      );
      await page.getByRole('button', { name: 'Make my designs' }).click();
      // BF-032: the confirm step is the editable card with "Looks right, make my designs".
      await expect(
        page.getByRole('button', { name: 'Looks right, make my designs' }),
      ).toBeVisible();
      expect(script.steps.length).toBeLessThanOrEqual(4);
      const tatva = await log.getByText('Tatva', { exact: true }).count();
      await expect(log.getByText(RULE_LABEL)).toHaveCount(tatva);
      await noAiWord(page);
      await serious(page, `script ${script.n} confirm`);
      if (script.n === 1 && !phone(info.project.name)) await shot(page, 'confirm-1440.png');
    });
  }
});
