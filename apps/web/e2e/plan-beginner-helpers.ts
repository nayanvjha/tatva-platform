import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Locator, type Page, type TestInfo, test } from '@playwright/test';
import { HONESTY_LABELS } from '../src/components/plan-studio/honesty';

// BF-170: shared steps for the beginner suite (`plan-beginner-*.spec.ts`, projects
// plan-beginner-desktop, plan-beginner-tablet and plan-beginner-phone). Selectors use roles and
// visible names. Every journey step goes through `step()`: axe-core (MPL-2.0, D-DS-094) finds no
// serious or critical violation, nothing scrolls sideways, and the word "AI" appears only inside
// the exact honesty labels (D-BF-1700). Run the suite with:
//   PLAN_STUDIO_E2E=on PLAN_BEGINNER_E2E=on pnpm --filter @tatva/web e2e:beginner
// (the script sets both switches; a production build is needed first).

// BF-180 (D-BF-1800): PLAN_E2E_BASE_URL points the journeys at staging; the config then starts no
// test server. The journey saves only in the browser, so it writes nothing on the server.
export const BASE = process.env.PLAN_E2E_BASE_URL ?? 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
// Screenshots: the BF-170 record folder on the laptop; inside test-results in CI (the docs folder is
// not part of the CI checkout).
export const RECORD =
  process.env.PLAN_BEGINNER_OUT ??
  (process.env.CI
    ? 'test-results/beginner-shots'
    : '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-170/shots');

/** The beginner screens are on in the test server only with both switches (D-BF-1701). */
export const beginnerOn =
  process.env.PLAN_STUDIO_E2E === 'on' && process.env.PLAN_BEGINNER_E2E === 'on';
export const SKIP_REASON = 'set PLAN_STUDIO_E2E=on PLAN_BEGINNER_E2E=on to run';

/** Phone projects are under 768 px wide and touch; tablet is 768 px; desktop is 1440 px. */
export const widthOf = (page: Page) => page.viewportSize()?.width ?? 0;
export const isPhone = (page: Page) => widthOf(page) < 768;

// ---------------------------------------------------------------------------------------------
// The "no AI word" check (D-BF-1700).

const AI_WORD = /\bAI\b/i;

/** Site-wide navigation link texts that name a Tatva AI page (kept exact, never a pattern). */
const SITE_NAV_LINKS = ['How Tatva AI works'] as const;

/**
 * The texts that still say "AI" after removing exactly the strings in `HONESTY_LABELS`, with a
 * little of the words around each. Nothing else is removed, not even a near match; the list of
 * labels is the product's own constant, never a copy.
 */
export function aiWordsOutsideLabels(texts: readonly string[]): string[] {
  // The site's Help menu links every page to the Tatva AI explainer ("How Tatva AI works", the
  // 29 Nov 2026 naming rule). That link names the explainer page; it is not Plan Studio claiming
  // Tatva AI drew the plan, so exactly that link text is removed too, and nothing near it.
  const labels = [...Object.values(HONESTY_LABELS), ...SITE_NAV_LINKS].sort(
    (a, b) => b.length - a.length,
  );
  const found: string[] = [];
  for (const text of texts) {
    let rest = text;
    for (const label of labels) rest = rest.split(label).join(' ');
    // The product name "Tatva AI" (founder naming rule, 29 Nov 2026) is not a claim; a bare "AI" is.
    rest = rest.split('Tatva AI').join(' ');
    const m = AI_WORD.exec(rest);
    if (m) {
      const from = Math.max(0, m.index - 30);
      found.push(
        rest
          .slice(from, m.index + 32)
          .replace(/\s+/g, ' ')
          .trim(),
      );
    }
  }
  return found;
}

/** The page's visible text and every `aria-label`, `title`, `alt` and `placeholder`. */
export const pageTexts = (page: Page) =>
  page.evaluate(() => {
    const out = [document.body.innerText];
    for (const attr of ['aria-label', 'title', 'alt', 'placeholder'])
      for (const el of document.querySelectorAll(`[${attr}]`))
        out.push(el.getAttribute(attr) ?? '');
    return out;
  });

/** Fails when the page says "AI" anywhere outside the exact honesty labels. */
export async function assertNoAiWord(page: Page, label = 'page') {
  const found = aiWordsOutsideLabels(await pageTexts(page));
  expect(found, `${label}: the word "AI" outside an honesty label`).toEqual([]);
}

// ---------------------------------------------------------------------------------------------
// Accessibility and layout.

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

/** Serious and critical axe findings (WCAG 2.2 AA tags), as words; an open dialog is the scope. */
export async function axeSerious(page: Page, label: string): Promise<string[]> {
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
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${label}: ${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
    );
}

/** How far the page is wider than the window (0 when nothing scrolls sideways). */
export const sideways = (page: Page) =>
  page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));

/**
 * One journey step: a screenshot for the record, no serious axe finding, nothing sideways and no
 * "AI" outside a label.
 */
export async function step(page: Page, info: TestInfo, name: string, opts: { axe?: boolean } = {}) {
  const dir = join(RECORD, info.project.name);
  mkdirSync(dir, { recursive: true });
  const file = `${info.titlePath.slice(-1)[0]!.replace(/\W+/g, '-').slice(0, 40)}-${name}.png`;
  await page.screenshot({ path: join(dir, file) });
  if (opts.axe !== false) expect(await axeSerious(page, name), `${name}: axe`).toEqual([]);
  expect(await sideways(page), `${name}: sideways scroll`).toBe(0);
  await assertNoAiWord(page, name);
}

// ---------------------------------------------------------------------------------------------
// No model or gateway call on the rule path.

const MODEL_ROUTES = /\/api\/v1\/plans\/(brief\/read|[^/]+\/assistant\/turn)/;

/** Records every request to a model route; the journey asserts the list stays empty. */
export function watchModelCalls(page: Page): string[] {
  const hits: string[] = [];
  page.on('request', (r) => {
    if (MODEL_ROUTES.test(r.url()) || /\/assistant\/turn/.test(r.url())) hits.push(r.url());
  });
  return hits;
}

// ---------------------------------------------------------------------------------------------
// The journey's words.

const conversationRegion = (page: Page) => page.locator('section[data-layout]');
const tatvaReplies = (page: Page) =>
  conversationRegion(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });
export const log = (page: Page) => page.getByRole('log', { name: 'Conversation with Tatva' });

/** Opens the Plan Studio home with an empty browser store. */
export async function openHome(page: Page) {
  await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
  await page.evaluate(() => window.localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await expect(
    page.getByRole('textbox', { name: 'Describe your home in your own words' }),
  ).toBeVisible();
}

/** Types the first sentence on the home screen and starts the conversation. */
export async function ask(page: Page, sentence: string) {
  await page.getByRole('textbox', { name: 'Describe your home in your own words' }).fill(sentence);
  await page.getByRole('button', { name: 'Start my design' }).click();
  await expect(log(page)).toContainText(sentence);
}

/** The question now waiting for an answer (its options are a group named by the question). */
export const currentQuestion = (page: Page): Locator =>
  conversationRegion(page).locator('div[role="group"][aria-labelledby]').last();

/** The message holding the question now waiting (its options, "I'm not sure", "Type my answer"). */
const currentQuestionMessage = (page: Page): Locator =>
  currentQuestion(page).locator('xpath=ancestor::li[1]');

/** Answers the question waiting with the option of that exact name. */
export async function answer(page: Page, choice: string) {
  const before = (await log(page).innerText()).length;
  await currentQuestionMessage(page).getByRole('button', { name: choice, exact: true }).click();
  // The answer is echoed ("Your answer: ...", or a line such as "We have taken north from your
  // front direction") before the next question.
  await expect.poll(async () => (await log(page).innerText()).length).toBeGreaterThan(before);
}

/**
 * Answers the questions until "Make my designs" shows, taking the first preferred answer each
 * question offers (else its first option). Returns the questions asked, in order. Focus moves to
 * each new question (copy deck rule; checked on every question).
 */
export async function answerQuestions(page: Page, preferred: readonly string[]) {
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const asked: string[] = [];
  for (let i = 0; i < 8; i++) {
    await expect(make.or(currentQuestion(page)).first()).toBeVisible();
    if (await make.isVisible()) break;
    const group = currentQuestion(page);
    const id = await group.getAttribute('aria-labelledby');
    const heading = page.locator(`[id="${id}"]`);
    const question = (await heading.innerText()).trim();
    if (asked.at(-1) === question) {
      await page.waitForTimeout(200);
      continue;
    }
    asked.push(question);
    await expect(heading, `focus on "${question}"`).toBeFocused();
    const names = (
      await currentQuestionMessage(page)
        .getByRole('button')
        .evaluateAll((els) =>
          els.map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()),
        )
    ).filter(Boolean);
    const pick = preferred.find((p) => names.includes(p)) ?? names[0]!;
    await answer(page, pick);
  }
  await expect(make).toBeVisible();
  return asked;
}

/** "Make my designs", then "Looks right, make my designs" on the confirm card. */
export async function makeDesigns(page: Page) {
  await page.getByRole('button', { name: 'Make my designs', exact: true }).click();
  const go = page.getByRole('button', { name: 'Looks right, make my designs' });
  await expect(go).toBeVisible();
  await go.click();
}

/** The option cards (one to three), after "Make my designs". */
export async function optionCards(page: Page): Promise<Locator> {
  const list = page.locator('main[data-plan-area]').getByRole('list', { name: 'Designs' });
  await expect(list).toBeVisible({ timeout: 120_000 });
  return list.locator(':scope > li article');
}

/** Chooses option n (1 is design A) and waits for the simple workspace. */
export async function chooseOption(page: Page, n: number) {
  const letter = String.fromCharCode(64 + n);
  await page.getByRole('button', { name: `Choose design ${letter}` }).click();
  await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
}

/** From 768 to 1199 px the conversation is a drawer that starts closed in the workspace. */
export async function openConversation(page: Page) {
  const open = page.getByRole('button', { name: 'Talk to Tatva', exact: true });
  if (await open.isVisible().catch(() => false)) await open.click();
}

/**
 * Types a change in the workspace conversation and waits for Tatva's reply. A "By how much?"
 * question is answered with `chip` (default "1 ft"). Returns the reply's text.
 */
export async function requestChange(page: Page, sentence: string, chip = '1 ft') {
  await openConversation(page);
  const before = await tatvaReplies(page).count();
  const box = conversationRegion(page).getByRole('textbox');
  await box.fill(sentence);
  await box.press('Enter');
  await expect.poll(() => tatvaReplies(page).count(), { timeout: 30_000 }).toBeGreaterThan(before);
  let reply = tatvaReplies(page).last();
  if ((await reply.innerText()).includes('By how much?')) {
    const asked = await tatvaReplies(page).count();
    await reply.getByRole('button', { name: chip, exact: true }).click();
    await expect.poll(() => tatvaReplies(page).count(), { timeout: 30_000 }).toBeGreaterThan(asked);
    reply = tatvaReplies(page).last();
  }
  return reply.innerText();
}

/** The change preview, when one is showing. */
export const preview = (page: Page) => page.getByTestId('edit-preview');

/** Whether the preview's Apply is on (a preview with a new hard finding holds Apply off). */
export async function canApply(page: Page) {
  if (!(await preview(page).isVisible())) return false;
  return preview(page).getByRole('button', { name: 'Apply', exact: true }).isEnabled();
}

/** Presses Apply on the preview and waits for it to close. */
export async function apply(page: Page) {
  await preview(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(preview(page)).toHaveCount(0);
}

/** Cancels the preview. */
export async function cancelPreview(page: Page) {
  await preview(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(preview(page)).toHaveCount(0);
}

/** The top bar's Undo (on a phone it is kept in the compact bar). */
export const undoButton = (page: Page) =>
  page.getByTestId('simple-top-bar').getByRole('button', { name: 'Undo', exact: true });

export const SCREENING = 'This is a screening check, not a building approval.';

/** Opens the checks list from the checks pill; the screening line heads every checks screen. */
export async function openChecks(page: Page) {
  await page.getByTestId('checks-pill').click();
  const list = page.getByTestId('checks-list');
  await expect(list).toBeVisible();
  await expect(list.locator('p').first()).toHaveText(SCREENING);
  return list;
}

/** Every room's accessible name on the plan (name, size, area), sorted: the plan in words. */
export const roomNames = (page: Page) =>
  page
    .locator('main [data-kind="room"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? '').sort());

/** The phone's targets: each visible button inside `scope` is at least 44 by 44 px. */
export async function expectTouchTargets(page: Page, scope: Locator, label: string) {
  if (!isPhone(page)) return;
  const small = await scope.getByRole('button').evaluateAll((els) =>
    els
      .map((b) => {
        const r = b.getBoundingClientRect();
        return {
          name: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim(),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      })
      .filter((b) => b.w > 0 && b.h > 0 && (b.w < 44 || b.h < 44)),
  );
  expect(small, `${label}: buttons under 44 px on a phone`).toEqual([]);
}

/** Reopens the most recent design from "Continue my design" on the home screen. */
export async function reopenFromHome(page: Page) {
  await page.getByRole('button', { name: 'Continue my design' }).click();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
}

/** Closes an open dialog or sheet with Escape. */
export const closeDialog = (page: Page) => page.keyboard.press('Escape');

/** Skips the test when the switches are off. */
export function needsBeginner() {
  test.skip(!beginnerOn, SKIP_REASON);
}
