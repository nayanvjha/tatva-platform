import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-110 (project plan-model-path, 1440 by 900): the model path on stubbed API answers. The test
// server on port 3010 has PLAN_STUDIO_MODEL_PATH=on (playwright.config.ts); port 3000 has it off,
// as everywhere outside this spec. The API is never reached: `page.route` answers
// GET /api/v1/plans/ai/status and POST /api/v1/plans/interpret in the browser. No real model.
// Run with:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-model-path
const ON = 'http://localhost:3010';
const OFF = 'http://localhost:3000';
const RULE_LABEL = "Understood by Tatva's rule-based reader (not Tatva AI)";
const MODEL_LABEL = 'Suggested by Tatva AI. Check before applying';
const FALLBACK_LINE = 'The usual reader answered this time.';
const LABELS = [
  RULE_LABEL,
  MODEL_LABEL,
  "From Tatva's rule table",
  "Explained by Tatva AI from Tatva's rule table",
  "Made by Tatva's layout rules (not Tatva AI)",
];
const WORDS = 'A 3 bedroom house on a 40 by 50 feet plot, east facing';

const cap = (enabled: boolean) => ({ enabled, reason: enabled ? 'on' : 'capability_off' });
const STATUS_ON = {
  capabilities: {
    plan_brief: cap(true),
    plan_edit: cap(true),
    plan_explain: cap(true),
    plan_render: cap(false),
  },
};
const MODEL_REPLY = {
  result: {
    kind: 'requirements',
    reader: 'model',
    patch: { bedrooms: 3, quotes: [{ field: 'bedrooms', quote: '3 bedroom' }] },
    quotes: ['3 bedroom'],
  },
  reader: 'model',
};

/** The conversation's text says "AI" only inside the exact labels. */
async function noAiWord(region: Locator) {
  let rest = await region.innerText();
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
}

const conversation = (page: Page) => page.locator('section[data-layout]');
const tatvaReplies = (page: Page) =>
  conversation(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });

async function start(page: Page, base: string) {
  await page.goto(`${base}/studio/plan`, { waitUntil: 'load' });
  await page.evaluate(() => window.localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('textbox', { name: 'Describe your home in your own words' }).fill(WORDS);
  await page.getByRole('button', { name: 'Start my design' }).click();
}

test.describe('Model path wiring (BF-110)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('switch on: a stubbed model reply shows the model label', async ({ page }) => {
    test.setTimeout(60_000);
    let asked = 0;
    await page.route('**/api/v1/plans/ai/status', (r) => r.fulfill({ json: STATUS_ON }));
    await page.route('**/api/v1/plans/interpret', async (r) => {
      asked++;
      const body = r.request().postDataJSON() as Record<string, unknown>;
      expect(body.purpose).toBe('brief');
      expect(JSON.stringify(body.context)).not.toMatch(/"x_mm"|"walls"|"nodes"/);
      await r.fulfill({ json: MODEL_REPLY });
    });
    await start(page, ON);
    await expect(conversation(page)).toContainText(MODEL_LABEL, { timeout: 20_000 });
    expect(asked).toBe(1);
    await expect(conversation(page)).not.toContainText(FALLBACK_LINE);
    await noAiWord(conversation(page));
  });

  test('switch on: a slow reply falls back to the rule reader after 10 s', async ({ page }) => {
    test.setTimeout(90_000);
    await page.route('**/api/v1/plans/ai/status', (r) => r.fulfill({ json: STATUS_ON }));
    // Never answered in time: the browser gives up at 10 s.
    await page.route('**/api/v1/plans/interpret', async (r) => {
      await new Promise((done) => setTimeout(done, 15_000));
      await r.fulfill({ json: MODEL_REPLY }).catch(() => {});
    });
    const began = Date.now();
    await start(page, ON);
    const reply = tatvaReplies(page).first();
    await expect(reply).toContainText(RULE_LABEL, { timeout: 30_000 });
    expect(Date.now() - began).toBeGreaterThanOrEqual(9_000);
    await expect(conversation(page)).toContainText(FALLBACK_LINE);
    await expect(conversation(page)).not.toContainText(MODEL_LABEL);
    await noAiWord(conversation(page));
  });

  test('switch off: no request to the API and no "AI" word outside the labels', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const calls: string[] = [];
    page.on('request', (req) => {
      if (/\/api\/v1\/plans\/(interpret|ai\/status)/.test(req.url())) calls.push(req.url());
    });
    await start(page, OFF);
    await expect(conversation(page)).toContainText(RULE_LABEL, { timeout: 20_000 });
    await expect(conversation(page)).not.toContainText(MODEL_LABEL);
    await expect(conversation(page)).not.toContainText(FALLBACK_LINE);
    await noAiWord(conversation(page));
    expect(calls).toEqual([]);
  });
});
