import { randomBytes } from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  applyPlanCommand,
  createBlankPlan,
  createBlankScene,
  measurement,
  validateScene,
} from '@tatva/design';

/**
 * G-03 task 2: share links in a signed-out browser, through the proxy, with real tokens made the way
 * the API makes them (32 random bytes, base64url: mixed case, `-` and `_` kept). The stub API is told
 * how each token answers (`POST /__e2e/shares`), the page's own server check reads it, and the
 * browser read is answered per test. The live check against the real API is in the G-03 record
 * (apps/api/test/share-links-live.test.ts). The plan kind needs the Plan Studio switch on:
 *   PLAN_STUDIO_E2E=on pnpm --filter @tatva/web exec playwright test e2e/share-links.spec.ts --project=desktop
 */
const PUBLIC = 'http://localhost:3000';
const STUB = 'http://127.0.0.1:4100';
const NOW = new Date().toISOString();
const planOn = process.env.PLAN_STUDIO_E2E === 'on';

function realToken(): string {
  for (;;) {
    const t = randomBytes(32).toString('base64url');
    if (/[A-Z]/.test(t) && /[a-z]/.test(t) && /[-_]/.test(t)) return t;
  }
}

async function register(path: string, status: number, body: unknown) {
  const res = await fetch(`${STUB}/__e2e/shares`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, status, body }),
  });
  expect(res.status).toBe(204);
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

function designBody() {
  const m = (mm: number) => measurement(mm, 'tape', { onSite: true });
  const scene = createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: m(3_600),
    depth: m(4_200),
    ceilingHeight: m(2_900),
  });
  return {
    title: 'Reading corner',
    room_type: 'bedroom',
    scene,
    validation: validateScene(scene),
    attribution: null,
    updated_at: NOW,
  };
}

const roomBody = {
  project_title: 'Main bedroom',
  version_number: 2,
  kind: 'ai_redesign',
  made_with_ai: true,
  image_url: `${STUB}/img/after.png`,
  before_url: `${STUB}/img/before.png`,
  urls_expire_at: new Date(Date.now() + 600_000).toISOString(),
  created_at: NOW,
  approved: false,
  // W1.01: the server's level on every shared room picture (a Tatva AI picture is level 1).
  output_level: 1,
  output_level_reason: 'Made with Tatva AI',
};

function planBody() {
  const scene = applyPlanCommand(createBlankPlan('Shared home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_600,
    h_mm: 4_200,
    name: 'Living',
    room_type: 'living',
  });
  return {
    title: 'Shared home',
    version: 1,
    status: 'user_edited',
    scene,
    findings: [],
    ladder: [],
    updated_at: NOW,
  };
}

async function noRedirect(page: Page, path: string) {
  const res = await page.request.get(`${PUBLIC}${path}`, { maxRedirects: 0 });
  return res;
}

test.describe('share links open signed out with their real token (G-03)', () => {
  test('a design share opens, keeps the token and sends no referrer', async ({ page }) => {
    const token = realToken();
    await register(`/api/v1/design/shared/${token}`, 200, designBody());
    const res = await noRedirect(page, `/shared/design/${token}`);
    expect(res.status()).toBe(200);
    expect(res.headers()['referrer-policy']).toBe('no-referrer');
    expect(res.headers()['x-robots-tag']).toBe('noindex, nofollow');
    await page.goto(`${PUBLIC}/shared/design/${token}`);
    expect(new URL(page.url()).pathname).toBe(`/shared/design/${token}`);
    await expect(page.getByRole('heading', { name: 'Reading corner' })).toBeVisible();
    await expect(page.getByTestId('design-plan')).toBeVisible();
  });

  test('a room share opens with its token kept', async ({ page }) => {
    const token = realToken();
    await register(`/api/v1/rooms/shared/${token}`, 200, {});
    await page.route('**/api/v1/rooms/shared/**', (route) => {
      expect(new URL(route.request().url()).pathname).toBe(`/api/v1/rooms/shared/${token}`);
      return json(route, 200, roomBody);
    });
    const res = await page.goto(`${PUBLIC}/shared/room/${token}`);
    expect(res?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(`/shared/room/${token}`);
    await expect(page.getByTestId('room-share-view')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Main bedroom' })).toBeVisible();
  });

  test('a plan share opens with its token kept', async ({ page }) => {
    test.skip(!planOn, 'the shared plan page exists only with PLAN_STUDIO on (PLAN_STUDIO_E2E=on)');
    const token = realToken();
    await register(`/api/v1/plans/shared/${token}`, 200, {});
    await page.route('**/api/v1/plans/shared/**', (route) => json(route, 200, planBody()));
    const res = await page.goto(`${PUBLIC}/studio/plan/shared/${token}`);
    expect(res?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(`/studio/plan/shared/${token}`);
    await expect(page.getByText('Shared home').first()).toBeVisible();
  });

  test('a revoked link answers 404 with the one private-or-expired page, never 403', async ({
    page,
  }) => {
    for (const [kind, apiPath] of [
      ['design', 'design'],
      ['room', 'rooms'],
    ] as const) {
      const token = realToken();
      await register(`/api/v1/${apiPath}/shared/${token}`, 404, {
        error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' },
      });
      const res = await page.goto(`${PUBLIC}/shared/${kind}/${token}`);
      expect(res?.status()).toBe(404);
      await expect(page.getByText('This link is private or has expired.')).toBeVisible();
    }
    const bad = await page.goto(`${PUBLIC}/shared/design/not-a-token`);
    expect(bad?.status()).toBe(404);
  });

  test('an upper-case prefix is lower-cased but the token is kept', async ({ page }) => {
    const token = realToken();
    const res = await noRedirect(page, `/Shared/Design/${token}`);
    expect(res.status()).toBe(301);
    expect(res.headers()['location']).toContain(`/shared/design/${token}`);
  });
});
