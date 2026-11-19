import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { type CDPSession, expect, type Page, test } from '@playwright/test';

// BF-150: the whole beginner journey in a phone browser, at 375 by 667, 390 by 844 and 412 by 915
// with touch (projects plan-phone-375, plan-phone-390 and plan-phone-412), and the same walk at
// 768 by 1024 and 1440 by 900 (plan-beginner-768 and plan-beginner-1440) so laptop and tablet
// layouts are seen too. Steps: type a sentence, answer the questions, see the options, compare,
// choose, change in words with a preview, see 3D, read the checks, saved. At every step: nothing
// scrolls sideways and axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation. On a
// phone also: question options at least 44 px tall in two columns, the composer above a simulated
// on-screen keyboard (a smaller visual viewport), safe-area padding on the top bar and the sheet,
// a long press on a room opens its card, compare one option at a time, 3D full screen with "Back
// to plan", and the Advanced line. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-phone-*' --project='plan-beginner-*'
// Screenshots go to records/BF-150/<phase>/ (PLAN_PHONE_PHASE=before for the first run, else
// after). With PLAN_PHONE_PHASE=before every layout check is soft, so one run lists every defect.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const PHASE = process.env.PLAN_PHONE_PHASE === 'before' ? 'before' : 'after';
const RECORD =
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-150';
const SHOTS = join(process.env.PLAN_PHONE_OUT ?? RECORD, PHASE);
const check = PHASE === 'before' ? expect.soft : expect;
const ADVANCED_LINE =
  'Detailed drawing is easier on a laptop or tablet. You can still make small changes here.';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

/** Serious and critical axe findings on the page, in words. */
async function axeFindings(page: Page, label: string): Promise<string[]> {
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
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${label}: ${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
    );
}

/** Sideways scroll: how far the page is wider than the window (0 when nothing scrolls). */
const sideways = (page: Page) =>
  page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));

/** The visible buttons smaller than 44 by 44 px inside a region (phone targets). */
const smallButtons = (page: Page, selector: string) =>
  page.evaluate(
    (sel) =>
      [...document.querySelectorAll(`${sel} button`)]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          const s = getComputedStyle(b);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
        })
        .map((b) => {
          const r = b.getBoundingClientRect();
          return {
            name: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim(),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        })
        .filter((b) => b.w < 44 || b.h < 44),
    selector,
  );

/**
 * Whether a CSS rule that matches the element pads it with each safe-area inset named. The
 * laptop browser has no notch, so the computed padding is the fallback (0); the rule is what
 * the phone uses.
 */
const safeAreaSides = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const sides = new Set<string>();
    const walk = (rules: CSSRuleList) => {
      for (const r of [...rules]) {
        if (r instanceof CSSStyleRule) {
          let hit = false;
          try {
            hit = el.matches(r.selectorText);
          } catch {
            hit = false;
          }
          if (!hit) continue;
          for (const m of r.cssText.matchAll(/safe-area-inset-(top|bottom|left|right)/g))
            sides.add(m[1]!);
        } else if ('cssRules' in r) {
          walk((r as CSSGroupingRule).cssRules);
        }
      }
    };
    for (const s of [...document.styleSheets]) {
      try {
        walk(s.cssRules);
      } catch {
        // A stylesheet from another origin cannot be read; the studio's own are same-origin.
      }
    }
    return [...sides].sort();
  }, selector);

const defects: string[] = [];

/** Visible text fields under 16 px (iOS Safari zooms the page when one of them gets focus). */
const smallFields = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('input:not([type="hidden"]), textarea, select')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && parseFloat(getComputedStyle(el).fontSize) < 16;
      })
      .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.id}`),
  );

/** One journey step: screenshot, no sideways scroll, 16 px fields on a phone, axe. */
async function step(page: Page, tag: string, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${tag}-${name}.png`) });
  const over = await sideways(page);
  if (over > 0) defects.push(`${tag} ${name}: scrolls sideways by ${over} px`);
  check(over, `${tag} ${name}: sideways scroll`).toBe(0);
  if (Number(tag) < 768) {
    const small = await smallFields(page);
    for (const f of small) defects.push(`${tag} ${name}: field under 16 px: ${f}`);
    check(small, `${tag} ${name}: fields under 16 px`).toEqual([]);
  }
  const found = await axeFindings(page, `${tag} ${name}`);
  defects.push(...found);
  check(found, `${tag} ${name}: axe`).toEqual([]);
}

/**
 * A stand-in for `window.visualViewport` whose height the test can lower, as the on-screen
 * keyboard does on a phone. Installed before the page's own scripts run.
 */
function fakeVisualViewport() {
  const target = new EventTarget();
  let kb = 0;
  // Accessors (not Object.assign, which would copy the getters' values once).
  const vv = Object.defineProperties(target, {
    width: { get: () => window.innerWidth },
    height: { get: () => window.innerHeight - kb },
    offsetTop: { value: 0 },
    offsetLeft: { value: 0 },
    pageTop: { value: 0 },
    pageLeft: { value: 0 },
    scale: { value: 1 },
  });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
  (window as unknown as { __keyboard: (px: number) => void }).__keyboard = (px: number) => {
    kb = px;
    target.dispatchEvent(new Event('resize'));
  };
}

const setKeyboard = (page: Page, px: number) =>
  page.evaluate(
    (n) => (window as unknown as { __keyboard: (px: number) => void }).__keyboard(n),
    px,
  );

/** One real finger held down (Chrome turns it into touch pointer events). */
async function fingerDown(page: Page, at: { x: number; y: number }): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  return cdp;
}
async function fingerUp(cdp: CDPSession) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

const top = (page: Page) => page.getByTestId('simple-top-bar');
const sheet = (page: Page) => page.locator('section[data-layout="sheet"]');
const conversation = (page: Page) => page.locator('section[data-layout]');
const tatvaReplies = (page: Page) =>
  conversation(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });

/** From 768 to 1199 px the conversation is a drawer that starts closed in the workspace. */
async function openConversation(page: Page) {
  const open = page.getByRole('button', { name: 'Talk to Tatva', exact: true });
  if (await open.isVisible().catch(() => false)) await open.click();
}

async function say(page: Page, words: string) {
  await openConversation(page);
  const box = conversation(page).getByRole('textbox');
  await box.fill(words);
  await box.press('Enter');
}

/** A room in the plan's visible area whose middle is the room itself, in client pixels. */
async function roomPoint(page: Page) {
  const main = (await page.getByTestId('simple-workspace').locator('main').boundingBox())!;
  const peek = await sheet(page).boundingBox();
  const area = {
    x0: main.x,
    x1: main.x + main.width,
    y0: main.y,
    y1: Math.min(main.y + main.height, peek?.y ?? Infinity),
  };
  return page.locator('polygon[data-kind="room"]').evaluateAll((els, a) => {
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      if (x < a.x0 + 8 || x > a.x1 - 160 || y < a.y0 + 60 || y > a.y1 - 8) continue;
      if (document.elementFromPoint(x, y) === el) return { x, y };
    }
    return null;
  }, area);
}

/** Answers the requirement questions and presses "Make my designs". */
async function answerQuestions(page: Page) {
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const answers = [
    'One floor',
    'East',
    'No parking after all',
    'No, design based on my other preferences',
  ];
  for (let i = 0; i < 10; i++) {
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
}

/** Tries sentences until one gives a preview whose Apply is on, then applies it. */
async function applyChange(page: Page, onPreview: () => Promise<void>): Promise<boolean> {
  const preview = page.getByTestId('edit-preview');
  await openConversation(page);
  for (const s of [
    'make the kitchen deeper',
    'make the living room bigger',
    'make the dining deeper',
    'add a store room next to the kitchen',
    'add a study next to the living room',
  ]) {
    const before = await tatvaReplies(page).count();
    await say(page, s);
    await expect(tatvaReplies(page)).toHaveCount(before + 1, { timeout: 30_000 });
    const reply = tatvaReplies(page).last();
    if ((await reply.innerText()).includes('By how much?')) {
      await reply.getByRole('button', { name: '1 ft', exact: true }).click();
      await expect(tatvaReplies(page)).toHaveCount(before + 2);
    }
    if (!(await preview.isVisible())) continue;
    const apply = preview.getByRole('button', { name: 'Apply', exact: true });
    if (!(await apply.isEnabled())) {
      await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
      continue;
    }
    await onPreview();
    await apply.click();
    await expect(preview).toHaveCount(0);
    return true;
  }
  return false;
}

test.describe('The beginner journey on phone widths (BF-150)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on to run',
  );

  test('describe, answer, options, compare, choose, change, 3D, checks, saved', async ({
    page,
  }, info) => {
    test.setTimeout(360_000);
    const width = page.viewportSize()!.width;
    const tag = String(width);
    const phone = width < 768;
    await page.addInitScript(fakeVisualViewport);
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });

    // 1. Home: type a sentence.
    const ask = page.getByRole('textbox', { name: 'Describe your home in your own words' });
    await expect(ask).toBeVisible();
    await step(page, tag, '01-home');
    await ask.fill('A 3 bedroom house on a 40 by 50 feet plot, east facing');
    await page.getByRole('button', { name: 'Start my design' }).click();

    // 2. Questions: picture options at least 44 px tall, two columns at phone widths.
    await expect(conversation(page)).toBeVisible();
    const qgroup = conversation(page).locator('div[role="group"][aria-labelledby]').last();
    if (await qgroup.isVisible().catch(() => false)) {
      const boxes = await qgroup.locator('button').evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          return { x: Math.round(r.x), h: Math.round(r.height) };
        }),
      );
      for (const b of boxes) check(b.h, `${tag} question option height`).toBeGreaterThanOrEqual(44);
      if (phone && boxes.length >= 2)
        check(new Set(boxes.map((b) => b.x)).size, `${tag} question columns`).toBe(2);
      // The question card and the composer stay above a simulated on-screen keyboard.
      if (phone) {
        await conversation(page).getByRole('textbox').last().focus();
        await setKeyboard(page, 300);
        const inner = await page.evaluate(() => window.innerHeight);
        const field = (await conversation(page).getByRole('textbox').last().boundingBox())!;
        check(
          field.y + field.height,
          `${tag} questions: composer above keyboard`,
        ).toBeLessThanOrEqual(inner - 300 + 1);
        check(field.y, `${tag} questions: composer on screen`).toBeGreaterThanOrEqual(0);
        await step(page, tag, '02b-questions-keyboard');
        await setKeyboard(page, 0);
      }
    }
    await step(page, tag, '02-questions');

    // 3. Answer the questions and confirm.
    await answerQuestions(page);
    await expect(page.getByRole('button', { name: 'Looks right, make my designs' })).toBeVisible();
    await step(page, tag, '03-confirm');
    await page.getByRole('button', { name: 'Looks right, make my designs' }).click();

    // 4. Options shown.
    const choose = page.getByRole('button', { name: 'Choose design A' });
    await expect(choose).toBeVisible({ timeout: 120_000 });
    await step(page, tag, '04-options');

    // 5. Compare: one option at a time on a phone, with "Next option" and "Previous option".
    const compare = page.getByRole('button', { name: 'Compare designs', exact: true });
    if (await compare.isVisible().catch(() => false)) {
      await compare.click();
      const panel = page.locator('section[aria-labelledby="compare-title"]');
      await expect(panel).toBeVisible();
      if (phone) {
        const next = panel.getByRole('button', { name: 'Next option', exact: true });
        check(await next.count(), `${tag} compare: Next option`).toBe(1);
        const shown = await panel
          .locator('ul[data-count] > li')
          .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 0).length);
        check(shown, `${tag} compare: one option at a time`).toBe(1);
        if (await next.count()) {
          await next.click();
          await expect(
            panel.getByRole('button', { name: 'Previous option', exact: true }),
          ).toBeEnabled();
        }
      }
      await step(page, tag, '05-compare');
      // BF-198 (D-BF-1987, BF-150's D-BF-1508): at 768 px opening compare closes the conversation
      // drawer, so "Back to the designs" is reached by a tap at every width (Playwright's click
      // checks nothing covers it).
      await panel.getByRole('button', { name: 'Back to the designs', exact: true }).click();
      await expect(panel).toHaveCount(0);
    }

    // 6. Choose design A: the workspace.
    await choose.click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
    // The honesty label of the layout rules is not cut off.
    await step(page, tag, '06-workspace');
    if (phone) {
      // Safe areas: the top bar and the sheet are padded with the insets (fallback 0).
      const bar = await safeAreaSides(page, '[data-testid="simple-top-bar"]');
      check(bar, `${tag} top bar safe area`).toEqual(
        expect.arrayContaining(['left', 'right', 'top']),
      );
      const sh = await safeAreaSides(page, 'section[data-layout="sheet"]');
      check(sh, `${tag} sheet safe area`).toEqual(
        expect.arrayContaining(['bottom', 'left', 'right']),
      );
      // The compact top bar: name, Undo, Menu; every target at least 44 px.
      check(await smallButtons(page, '[data-testid="simple-top-bar"]'), `${tag} top bar`).toEqual(
        [],
      );

      // 7. A long press on a room opens its card in the sheet, while the finger is still down.
      const at = await roomPoint(page);
      check(at, `${tag} a room to press`).not.toBeNull();
      if (at) {
        const cdp = await fingerDown(page, at);
        await page.waitForTimeout(800);
        const open = await page.getByTestId('selected-thing-slot').isVisible();
        if (!open) defects.push(`${tag} long press: no card while held`);
        check(open, `${tag} long press opens the card`).toBe(true);
        // No text was selected by the press (the browser's own text menu needs a selection).
        const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
        check(selected, `${tag} long press selects no text`).toBe('');
        await fingerUp(cdp);
        await expect(page.getByTestId('selected-thing-slot')).toBeVisible();
        await expect(sheet(page)).toHaveAttribute('data-sheet', 'half');
        await step(page, tag, '07-long-press-card');
        await page.keyboard.press('Escape');
        await page
          .getByTestId('simple-workspace')
          .locator('main')
          .click({ position: { x: 4, y: 200 } });
      }

      // The sheet: "Show more" and "Show less" buttons for people who cannot drag.
      await sheet(page).getByRole('button', { name: 'Show more' }).first().click();
      await expect(sheet(page)).not.toHaveAttribute('data-sheet', 'peek');
      await sheet(page).getByRole('button', { name: 'Show less' }).first().click();

      // 8. The keyboard never covers the composer (a smaller visual viewport).
      const box = sheet(page).getByRole('textbox').last();
      await box.focus();
      await setKeyboard(page, 320);
      const inner = await page.evaluate(() => window.innerHeight);
      const field = (await box.boundingBox())!;
      check(
        field.y + field.height,
        `${tag} workspace: composer above keyboard`,
      ).toBeLessThanOrEqual(inner - 320 + 1);
      check(field.y, `${tag} workspace: composer on screen`).toBeGreaterThanOrEqual(0);
      const shTop = (await sheet(page).boundingBox())!.y;
      check(shTop, `${tag} workspace: sheet top on screen`).toBeGreaterThanOrEqual(0);
      await step(page, tag, '08-keyboard');
      await setKeyboard(page, 0);
    }

    // 9. Change in words, with a preview.
    const changed = await applyChange(page, () => step(page, tag, '09-preview'));
    check(changed, `${tag} a change in words applied`).toBe(true);
    if (phone) await sheet(page).getByRole('textbox').last().press('Escape');

    // 10. See my home in 3D: full screen on a phone, with "Back to plan".
    const see3d = page.getByTestId('see-3d');
    await see3d.click();
    if (phone) {
      const back = page.getByRole('button', { name: 'Back to plan', exact: true });
      check(await back.count(), `${tag} 3D: Back to plan`).toBe(1);
      const vp = page.viewportSize()!;
      const plan = (await page.getByTestId('simple-workspace').locator('main').boundingBox())!;
      check(plan.height, `${tag} 3D: full screen`).toBeGreaterThanOrEqual(vp.height - 2);
      await step(page, tag, '10-3d');
      if (await back.count()) await back.click();
      else await page.getByTestId('back-to-2d').click();
    } else {
      await step(page, tag, '10-3d');
      await page.getByTestId('back-to-2d').click();
    }
    await expect(page.locator('svg[role="application"]')).toBeVisible();

    // 11. Read a check.
    await page.getByTestId('checks-pill').click();
    await expect(page.getByTestId('checks-list')).toBeVisible();
    await step(page, tag, '11-checks');
    await page.keyboard.press('Escape');

    // 12. Saved on this device.
    await expect(page.getByTestId('simple-workspace')).toContainText('Saved on this device only');
    if (phone) {
      await top(page).getByRole('button', { name: 'Menu', exact: true }).click();
      await step(page, tag, '12-saved-menu');
      // Advanced editing on a phone: the line about detailed drawing.
      await page
        .getByTestId('simple-menu')
        .getByRole('button', { name: 'Advanced editing', exact: true })
        .click();
      await page
        .getByRole('dialog', { name: 'Advanced editing' })
        .getByRole('button', { name: 'Open' })
        .click();
      const line = page.getByText(ADVANCED_LINE, { exact: true });
      check(await line.count(), `${tag} Advanced line`).toBe(1);
      await step(page, tag, '13-advanced');
    } else {
      await step(page, tag, '12-saved');
    }

    writeFileSync(
      join(SHOTS, `${tag}-defects.json`),
      JSON.stringify({ project: info.project.name, defects }, null, 2),
    );
  });
  // D-BF-1501: until the founder reads the readout on the low-end Android phone, the figures under
  // four times CPU throttling on the laptop stand in, labelled "laptop proxy, not a phone result".
  test('timing readout under 4x CPU throttling (laptop proxy, not a phone result)', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'plan-phone-412', 'measured once, at 412 px');
    test.setTimeout(360_000);
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    // Without `?timing=1` there is no readout.
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByTestId('timing')).toHaveCount(0);
    await page.goto(`${BASE}/studio/plan?timing=1`, { waitUntil: 'load' });
    await expect(page.getByTestId('timing')).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page
      .getByRole('textbox', { name: 'Describe your home in your own words' })
      .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing');
    await page.getByRole('button', { name: 'Start my design' }).click();
    await answerQuestions(page);
    await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
    const choose = page.getByRole('button', { name: 'Choose design A' });
    await expect(choose).toBeVisible({ timeout: 180_000 });
    await choose.click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 60_000 });
    expect(await applyChange(page, async () => {})).toBe(true);
    // Pan the plan with one finger.
    const at = await roomPoint(page);
    expect(at).not.toBeNull();
    const finger = await fingerDown(page, at!);
    for (let i = 1; i <= 20; i++)
      await finger.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: at!.x - i * 4, y: at!.y + i * 2 }],
      });
    await fingerUp(finger);
    const read = (key: string) =>
      page.locator(`[data-testid="timing"] dd[data-key="${key}"]`).getAttribute('data-ms');
    await expect.poll(() => read('designs')).not.toBeNull();
    await expect.poll(() => read('change')).not.toBeNull();
    await expect.poll(() => read('pan_frame')).not.toBeNull();
    const figures = {
      label: 'laptop proxy, not a phone result',
      cpu_throttling: 4,
      viewport: page.viewportSize(),
      designs_ms: Number(await read('designs')),
      change_ms: Number(await read('change')),
      slowest_pan_frame_ms: Number(await read('pan_frame')),
    };
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await cdp.detach();
    mkdirSync(join(process.env.PLAN_PHONE_OUT ?? RECORD), { recursive: true });
    writeFileSync(
      join(process.env.PLAN_PHONE_OUT ?? RECORD, `timing-proxy-${PHASE}.json`),
      JSON.stringify(figures, null, 2),
    );
    info.annotations.push({ type: 'timing', description: JSON.stringify(figures) });
    await page.screenshot({ path: join(SHOTS, '412-timing-readout.png') });
  });
});
