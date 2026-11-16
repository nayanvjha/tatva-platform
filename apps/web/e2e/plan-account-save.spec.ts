import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';

// BF-081 walk (DS-008 and DS-010 with the beginner changes) in a real browser against a stubbed
// API (page.route; no real server, no SMS). On a laptop (plan-account-save) and at 375 px
// (plan-account-save-phone):
// 1. make a first design without signing in (an example home in Simple mode);
// 2. the calm offer "Save to my account so you can open this design on any device." shows;
// 3. "Save to my account", sign in with the staging test number 9000000010 and a code;
// 4. "Move your designs to your account" opens with every design ticked; move;
// 5. the status says "Saved to your account"; an edit is saved to the account (PUT).
// Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-account-save --project=plan-account-save-phone
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_ACCOUNT_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-081';
const MODE_KEY = 'tatva.plans.mode.v1';
const USER = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const PLAN = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-11-16T10:00:00.000Z';

const phone = (name: string) => name.endsWith('-phone');
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const me = {
  id: USER,
  name: null,
  phone_last2: '10',
  email: null,
  email_verified: false,
  email_pending: false,
  locale: 'en-IN',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
  push_quiet_hours: false,
  contact_warning_seen: false,
  consent: { required: false, reason: null, notice_ids: [] },
  onboarding: {
    name_done: false,
    role_done: true,
    homeowner_done: false,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: NOW,
};

interface Stub {
  signedIn: boolean;
  puts: { base_version: number; kind?: string }[];
  version: number;
  scene: unknown;
}

async function stubApi(page: Page): Promise<Stub> {
  const s: Stub = { signedIn: false, puts: [], version: 1, scene: null };
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const detail = () => ({
    id: PLAN,
    title: (s.scene as { name?: string } | null)?.name ?? 'Home',
    current_version: s.version,
    status: 'user_edited',
    errors: 0,
    warnings: 0,
    updated_at: NOW,
    project_id: PROJECT,
    scene: s.scene,
    findings: [],
    ladder: [],
  });
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const method = req.method();
    if (path === '/auth/web/status') return json(route, 200, { enabled: true });
    if (path === '/me')
      return s.signedIn
        ? json(route, 200, me)
        : json(route, 401, {
            error: { code: 'UNAUTHENTICATED', message: 'x', details: {}, request_id: 'r' },
          });
    if (path === '/auth/otp/request' && method === 'POST') {
      const body = req.postDataJSON() as { phone: string };
      expect(body.phone).toBe('+919000000010');
      return json(route, 202, { resend_after_s: 30, expires_in_s: 300 });
    }
    if (path === '/auth/web/verify' && method === 'POST') {
      s.signedIn = true;
      return json(route, 200, {
        user: me,
        is_new: false,
        next: 'home',
        session: { expires_at: NOW },
      });
    }
    if (path === '/home-projects' && method === 'POST') {
      const body = req.postDataJSON() as { name: string };
      return json(route, 201, {
        id: PROJECT,
        name: body.name,
        archived: false,
        plan_count: 0,
        updated_at: NOW,
        cover: null,
        brief: null,
        requirements: null,
        design: null,
        plans: [],
      });
    }
    if (path.startsWith('/home-projects/') && method === 'PATCH') return json(route, 200, {});
    if (path === '/plans' && method === 'POST') {
      s.scene = (req.postDataJSON() as { scene: unknown }).scene;
      s.version = 1;
      return json(route, 201, detail());
    }
    if (path === `/plans/${PLAN}` && method === 'PUT') {
      const body = req.postDataJSON() as { base_version: number; kind?: string; scene: unknown };
      s.puts.push({ base_version: body.base_version, kind: body.kind });
      s.scene = body.scene;
      s.version += 1;
      return json(route, 200, detail());
    }
    if (path === `/plans/${PLAN}` && method === 'GET') return json(route, 200, detail());
    return json(route, 404, {
      error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' },
    });
  });
  return s;
}

test.describe('Save to my account (BF-081)', () => {
  test('first design, offer, sign in, move, "Saved to your account"', async ({ page }, info) => {
    test.setTimeout(120_000);
    const stub = await stubApi(page);
    await page.goto(`${BASE}/healthz`);
    await page.evaluate(([k]) => window.localStorage.setItem(k!, 'simple'), [MODE_KEY]);
    // 1. A first design without signing in.
    await page.goto(`${BASE}/studio/plan/examples`, { waitUntil: 'load' });
    const start = page.getByRole('button', { name: /^Start from this example/ });
    await expect(start).toHaveCount(3, { timeout: 60_000 });
    await start.first().click();
    await expect(page.locator('svg[role="application"]')).toBeVisible({ timeout: 30_000 });

    // 2. The calm offer, one line under the top bar.
    const offer = page.getByTestId('account-offer');
    await expect(offer).toContainText(
      'Save to my account so you can open this design on any device.',
      { timeout: 15_000 },
    );
    await expect(page.getByText(/\bAI\b/)).toHaveCount(0);
    if (phone(info.project.name)) expect(await noSidewaysScroll(page)).toBe(true);

    // 3. Sign in with the staging test number (allow-listed, no SMS).
    await offer.getByRole('button', { name: 'Save to my account' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Mobile number').fill('9000000010');
    await dialog.getByRole('button', { name: 'Send code' }).click();
    await dialog.getByLabel('6 digit code').fill('123456');
    await dialog.getByRole('button', { name: 'Sign in' }).click();

    // 4. Every browser design is ticked; move them.
    const move = page.getByTestId('move-to-account');
    await expect(move).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Move your designs to your account' }),
    ).toBeVisible();
    const boxes = move.locator('input[type="checkbox"]');
    expect(await boxes.count()).toBeGreaterThan(0);
    for (const b of await boxes.all()) await expect(b).toBeChecked();
    if (phone(info.project.name)) expect(await noSidewaysScroll(page)).toBe(true);
    await move.getByRole('button', { name: 'Move to my account' }).click();
    await expect(move).toContainText('is now in your account');
    await move.getByRole('button', { name: 'Keep the copies' }).click();

    // 5. "Saved to your account"; an edit is saved to the account with base_version 1.
    await expect(page.getByText('Saved to your account').first()).toBeAttached();
    await expect(page.getByTestId('account-offer')).toHaveCount(0);
    if (!phone(info.project.name)) {
      const name = page.getByRole('textbox', { name: 'Plan name' });
      await name.fill('Our account home');
      await name.press('Enter');
      await expect.poll(() => stub.puts.length, { timeout: 20_000 }).toBeGreaterThan(0);
      expect(stub.puts[0]).toEqual({ base_version: 1, kind: 'autosave' });
      await expect(page.getByText('Saved to your account').first()).toBeAttached();
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, 'saved-to-account.png'), fullPage: true });
    } else {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, 'saved-to-account-375.png'), fullPage: true });
    }
  });
});
