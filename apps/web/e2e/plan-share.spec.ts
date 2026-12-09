import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';

// BF-140 walk (DS-059 with the beginner words) in a real browser against a stubbed API (page.route;
// no real server, no SMS), on a laptop (plan-share) and at 375 px (plan-share-phone):
// 1. make a first design, save it to the account (sign in with the test number 9000000010, move);
// 2. "Share" in the Simple top bar (or the phone menu) opens "Share your home plan";
// 3. "Make a view-only link" with the default 30 days; "Copy link";
// 4. open the link in a new browser context (no sign-in): the banner and the screening line;
// 5. "Stop sharing"; the link now shows the stopped-working page.
// axe (serious or critical) on the dialog and on the shared page.
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-share --project=plan-share-phone
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_SHARE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-140';
const MODE_KEY = 'tatva.plans.mode.v1';
const SHOTS_196 =
  process.env.PLAN_REPAIRS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-196';
const USER = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const PLAN = '44444444-4444-4444-8444-444444444444';
const SHARE = '55555555-5555-4555-8555-555555555555';
const TOKEN = 'T'.repeat(43);
const NOW = '2026-11-16T10:00:00.000Z';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

const phone = (name: string) => name.endsWith('-phone');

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

const me = {
  id: USER,
  name: 'Asha Rao',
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
    name_done: true,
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
  scene: unknown;
  version: number;
  linkLive: boolean;
  linkMade: boolean;
  expiry: string | null;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const notFound = (route: Route, code = 'NOT_FOUND') =>
  json(route, 404, { error: { code, message: 'x', details: {}, request_id: 'r' } });

/** The link holder's read: the current version only, no owner identity. */
async function stubShared(page: Page, s: Stub) {
  await page.route('**/api/v1/plans/shared/**', async (route) => {
    if (!s.linkLive) return notFound(route, 'PLAN_SHARE_NOT_FOUND');
    return json(route, 200, {
      title: (s.scene as { name?: string } | null)?.name ?? 'Home',
      version: s.version,
      status: 'user_edited',
      scene: s.scene,
      findings: [],
      ladder: [],
      updated_at: NOW,
    });
  });
}

async function stubApi(page: Page, s: Stub) {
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
    my_role: 'owner',
  });
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const method = req.method();
    if (path.startsWith('/plans/shared/')) return route.fallback();
    if (path === '/auth/web/status') return json(route, 200, { enabled: true });
    if (path === '/me')
      return s.signedIn
        ? json(route, 200, me)
        : json(route, 401, {
            error: { code: 'UNAUTHENTICATED', message: 'x', details: {}, request_id: 'r' },
          });
    if (path === '/auth/otp/request' && method === 'POST')
      return json(route, 202, { resend_after_s: 30, expires_in_s: 300 });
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
      s.scene = (req.postDataJSON() as { scene: unknown }).scene;
      s.version += 1;
      return json(route, 200, detail());
    }
    if (path === `/plans/${PLAN}` && method === 'GET') return json(route, 200, detail());
    if (path === `/plans/${PLAN}/shares` && method === 'GET')
      return json(route, 200, {
        links: s.linkLive
          ? [{ id: SHARE, created_at: NOW, expires_at: '2026-12-16T10:00:00.000Z' }]
          : [],
        members: [],
        conversations: [],
        limits: { members_per_plan: 10, links_per_plan: 5 },
      });
    if (path === `/plans/${PLAN}/shares` && method === 'POST') {
      s.expiry = (req.postDataJSON() as { expiry: string }).expiry;
      s.linkLive = true;
      s.linkMade = true;
      return json(route, 201, {
        share_id: SHARE,
        token: TOKEN,
        expires_at: '2026-12-16T10:00:00.000Z',
      });
    }
    if (path === `/plans/${PLAN}/shares/${SHARE}` && method === 'DELETE') {
      s.linkLive = false;
      return route.fulfill({ status: 204 });
    }
    if (path === `/plans/${PLAN}/threads` || path.startsWith(`/plans/${PLAN}/threads?`))
      return json(route, 200, { items: [], unread_count: 0, people: [] });
    if (path === '/conversations')
      return json(route, 200, {
        data: [],
        next_cursor: null,
        meta: { unread_conversations: 0, new_total: null },
      });
    return notFound(route);
  });
}

test.describe('Share with my architect (BF-140)', () => {
  test('make a link, open it elsewhere, stop it', async ({ page, browser }, info) => {
    test.setTimeout(180_000);
    const s: Stub = {
      signedIn: false,
      scene: null,
      version: 1,
      linkLive: false,
      linkMade: false,
      expiry: null,
    };
    await stubApi(page, s);
    await stubShared(page, s);
    await page.goto(`${BASE}/healthz`);
    await page.evaluate(([k]) => window.localStorage.setItem(k!, 'simple'), [MODE_KEY]);
    // 1. A first design, saved to the account.
    await page.goto(`${BASE}/studio/plan/examples`, { waitUntil: 'load' });
    const start = page.getByRole('button', { name: /^Start from this example/ });
    await expect(start).toHaveCount(3, { timeout: 60_000 });
    await start.first().click();
    await expect(page.locator('svg[role="application"]')).toBeVisible({ timeout: 30_000 });
    const offer = page.getByTestId('account-offer');
    await expect(offer).toBeVisible({ timeout: 15_000 });
    await offer.getByRole('button', { name: 'Save to my account' }).click();
    const signIn = page.getByRole('dialog');
    await signIn.getByLabel('Mobile number').fill('9000000010');
    await signIn.getByRole('button', { name: 'Send code' }).click();
    await signIn.getByLabel('6 digit code').fill('123456');
    await signIn.getByRole('button', { name: 'Sign in' }).click();
    const move = page.getByTestId('move-to-account');
    await move.getByRole('button', { name: 'Move to my account' }).click();
    await expect(move).toContainText('is now in your account');
    await move.getByRole('button', { name: 'Keep the copies' }).click();
    await expect(page.getByText('Saved to your account').first()).toBeAttached();

    // 2. Share, from the top bar (laptop) or the phone menu.
    if (phone(info.project.name)) {
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('button', { name: 'Share', exact: true }).click();
    } else {
      await page.getByTestId('simple-share').click();
    }
    const dialog = page.getByRole('dialog', { name: 'Share your home plan' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Share with my architect');
    await expect(dialog).toContainText(
      'Anyone with this link can look at your plan. They cannot change it.',
    );
    await expect(dialog).toContainText('You have not shared this plan yet.');
    await expect(dialog.getByRole('radio', { name: '30 days' })).toBeChecked();
    await serious(page, 'share dialog');

    // 3. Make the link and copy it.
    await dialog.getByRole('button', { name: 'Make a view-only link' }).click();
    const linkField = dialog.getByTestId('share-link').locator('input');
    await expect(linkField).toHaveValue(new RegExp(`/studio/plan/shared/${TOKEN}$`));
    expect(s.expiry).toBe('30_days');
    await dialog.getByRole('button', { name: 'Copy link' }).click();
    await expect(dialog.getByTestId('share-live')).toHaveText('Link copied.');
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({
      path: join(SHOTS, phone(info.project.name) ? 'share-dialog-375.png' : 'share-dialog.png'),
      fullPage: true,
    });

    // 4. Open the link in a new context with no sign-in.
    const other = await browser.newContext(
      phone(info.project.name) ? { viewport: { width: 375, height: 812 } } : {},
    );
    const guest = await other.newPage();
    await stubShared(guest, s);
    await guest.goto(`${BASE}/studio/plan/shared/${TOKEN}`, { waitUntil: 'load' });
    await expect(guest.getByTestId('shared-banner')).toHaveText(
      'Shared with you. You can look at this plan but not change it.',
      { timeout: 30_000 },
    );
    await expect(
      guest.getByText('This is a screening check, not a building approval.').first(),
    ).toBeVisible();
    await expect(guest.getByRole('button', { name: 'See in 3D' })).toBeVisible();
    await expect(guest.getByText(/\bAI\b/)).toHaveCount(0);
    await expect(guest.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await serious(guest, 'shared page');
    await guest.screenshot({
      path: join(SHOTS, phone(info.project.name) ? 'shared-view-375.png' : 'shared-view.png'),
      fullPage: true,
    });

    // 5. Stop sharing: the link stops working.
    await dialog.getByRole('button', { name: 'Stop sharing' }).click();
    await expect(dialog.getByTestId('share-live')).toHaveText('This link no longer works.');
    await guest.reload({ waitUntil: 'load' });
    await expect(guest.getByTestId('shared-stopped')).toContainText(
      'This link has stopped working. Ask the person who shared it for a new one.',
      { timeout: 30_000 },
    );
    await other.close();
  });
});

// BF-196 item 3: a plan shared with this member to view (viewer) or comment on (commenter), opened
// through the account path (`/studio/plan?plan=<id>`, as "Shared with me" links it). The editor
// says why it cannot save, offers no saving or sharing, and sends no save after an edit.
/** The first sign-in on a browser offers to move its designs; "Not now" (or "Close") answers it. */
async function closeMoveOffer(page: Page) {
  const move = page.getByTestId('move-to-account');
  await expect(move).toBeVisible({ timeout: 15_000 });
  await move
    .getByRole('button', { name: /^(Not now|Close)$/ })
    .first()
    .click();
  await expect(move).toHaveCount(0);
}

test.describe('A shared plan opened to view or comment on (BF-196)', () => {
  for (const role of ['viewer', 'commenter'] as const) {
    test(`a ${role} sees the view-only line and nothing is saved`, async ({ page }, info) => {
      test.setTimeout(120_000);
      const scene = applyPlanCommand(createBlankPlan('Sharma home'), {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 4_000,
        h_mm: 4_000,
        name: 'Bedroom',
        room_type: 'bedroom',
        source: 'user',
      });
      const writes: string[] = [];
      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace('/api/v1', '');
        if (req.method() !== 'GET') writes.push(`${req.method()} ${path}`);
        if (path === '/auth/web/status') return json(route, 200, { enabled: true });
        if (path === '/me') return json(route, 200, me);
        if (path === `/plans/${PLAN}` && req.method() === 'GET')
          return json(route, 200, {
            id: PLAN,
            title: 'Sharma home',
            current_version: 2,
            status: 'user_edited',
            errors: 0,
            warnings: 0,
            updated_at: NOW,
            project_id: PROJECT,
            scene,
            findings: [],
            ladder: [],
            my_role: role,
          });
        if (path.startsWith(`/plans/${PLAN}/threads`))
          return json(route, 200, { items: [], unread_count: 0, people: [] });
        if (path === '/conversations')
          return json(route, 200, {
            data: [],
            next_cursor: null,
            meta: { unread_conversations: 0, new_total: null },
          });
        return notFound(route);
      });
      await page.goto(`${BASE}/healthz`);
      await page.evaluate(([k]) => window.localStorage.setItem(k!, 'advanced'), [MODE_KEY]);
      await page.goto(`${BASE}/studio/plan?plan=${PLAN}`, { waitUntil: 'load' });
      const canvas = page.locator('svg[role="application"]');
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      await closeMoveOffer(page);
      const line = page.getByTestId('view-only-line');
      await expect(line).toHaveText(
        role === 'commenter'
          ? 'You can view and comment on this plan. Only the owner can change it.'
          : 'You can view this plan. Only the owner can change it.',
      );
      await expect(page.getByText('View only', { exact: true }).first()).toBeAttached();
      await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
      await expect(page.getByText('Saved to your account')).toHaveCount(0);
      // An edit (the plan renamed) stays in this browser: no save reaches the account.
      const name = page.getByLabel('Plan name');
      await name.fill('Sharma home, my idea');
      await name.press('Tab');
      await expect(name).toHaveValue('Sharma home, my idea');
      await page.waitForTimeout(4_000);
      expect(writes).toEqual([]);
      mkdirSync(SHOTS_196, { recursive: true });
      await page.screenshot({ path: join(SHOTS_196, `after-3-${role}-${info.project.name}.png`) });
    });
  }

  // The control: the same rename by an editor is saved to the account, so the walk above would
  // see a save if one were sent.
  test('an editor making the same edit saves it', async ({ page }) => {
    test.setTimeout(120_000);
    const scene = applyPlanCommand(createBlankPlan('Sharma home'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Bedroom',
      room_type: 'bedroom',
      source: 'user',
    });
    const writes: string[] = [];
    let version = 2;
    const detail = () => ({
      id: PLAN,
      title: 'Sharma home',
      current_version: version,
      status: 'user_edited',
      errors: 0,
      warnings: 0,
      updated_at: NOW,
      project_id: PROJECT,
      scene,
      findings: [],
      ladder: [],
      my_role: 'editor',
    });
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace('/api/v1', '');
      if (req.method() !== 'GET') writes.push(`${req.method()} ${path}`);
      if (path === '/auth/web/status') return json(route, 200, { enabled: true });
      if (path === '/me') return json(route, 200, me);
      if (path === `/plans/${PLAN}` && req.method() === 'PUT') {
        version += 1;
        return json(route, 200, detail());
      }
      if (path === `/plans/${PLAN}`) return json(route, 200, detail());
      if (path.startsWith(`/plans/${PLAN}/threads`))
        return json(route, 200, { items: [], unread_count: 0, people: [] });
      if (path === '/conversations')
        return json(route, 200, {
          data: [],
          next_cursor: null,
          meta: { unread_conversations: 0, new_total: null },
        });
      return notFound(route);
    });
    await page.goto(`${BASE}/healthz`);
    await page.evaluate(([k]) => window.localStorage.setItem(k!, 'advanced'), [MODE_KEY]);
    await page.goto(`${BASE}/studio/plan?plan=${PLAN}`, { waitUntil: 'load' });
    await expect(page.locator('svg[role="application"]')).toBeVisible({ timeout: 30_000 });
    await closeMoveOffer(page);
    await expect(page.getByTestId('view-only-line')).toHaveCount(0);
    // MVP-T18: the plan belongs to a home project, so the requirement list chip opens it.
    await expect(page.getByTestId('requirements-chip')).toHaveAttribute(
      'href',
      `/projects/${PROJECT}#requirements`,
    );
    const name = page.getByLabel('Plan name');
    await name.fill('Sharma home, my idea');
    await name.press('Tab');
    await expect.poll(() => writes, { timeout: 15_000 }).toContain(`PUT /plans/${PLAN}`);
  });
});
