import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, type Route, test } from '@playwright/test';

// BF-141 walk (DS-053 and DS-054 with the beginner words) in a real browser against a stubbed API
// (page.route; no real server, no SMS), on a laptop:
// 1. make a first design and save it to the account (the BF-140 path);
// 2. "Check report" from the Project menu: the disclaimer and "Download the check report";
// 3. "Ask an architect to review": choose the stub architect, send, "Request sent to Meera.";
// 4. the checks open with the one review line "Waiting for Meera" (never the ladder);
// 5. the stub professional submits: opening the checks again, the line says "Reviewed by Meera Rao on ...";
// 6. the reviewer's workspace page for the stub professional;
// 7. a save makes a new version: the line says the review is out of date.
// axe (serious or critical) on the report, the request dialog, the checks and the workspace.
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-review
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_REVIEW_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-141';
const MODE_KEY = 'tatva.plans.mode.v1';
const USER = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const PLAN = '44444444-4444-4444-8444-444444444444';
const PRO = '66666666-6666-4666-8666-666666666666';
const REVIEW = '77777777-7777-4777-8777-777777777777';
const NOW = '2026-11-16T10:00:00.000Z';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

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
  review: 'none' | 'requested' | 'submitted';
  reviewedVersion: number;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const notFound = (route: Route) =>
  json(route, 404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } });

const disclaimer =
  "These checks are Tatva's own reading of the plan against the named sources. They are not a building approval or a certificate of code compliance. Regulation findings need a professional's review.";

function report(s: Stub) {
  return {
    plan_id: PLAN,
    version: s.version,
    title: (s.scene as { name?: string } | null)?.name ?? 'Home',
    rules_version: 'plan-rules-2026.11-v2',
    generated_at: NOW,
    status: 'user_edited',
    stored_status: 'user_edited',
    summary: {
      errors: 0,
      warnings: 0,
      info: 0,
      by_basis: { geometric: 0, regulation: 0, guideline: 0, assumption: 0, preference: 0 },
    },
    sections: [],
    light_air: [],
    measurements: [{ source: 'user', count: 4 }],
    ladder: [],
    disclaimer,
  };
}

function summary(s: Stub) {
  return {
    id: REVIEW,
    plan_id: PLAN,
    version: s.reviewedVersion,
    status: s.review === 'submitted' ? 'submitted' : 'requested',
    scope: ['layout', 'room_sizes', 'light_air'],
    request_note: null,
    reviewer_name: 'Meera Rao',
    reviewer_first_name: 'Meera',
    reviewer_professional_id: PRO,
    registration: { body: 'coa', number: 'CA/2010/12345', checked_at: '2026-10-01T00:00:00.000Z' },
    outcome: s.review === 'submitted' ? 'no_concerns' : null,
    summary: s.review === 'submitted' ? 'The layout works.' : null,
    decline_reason: null,
    requested_at: NOW,
    responded_at: null,
    submitted_at: s.review === 'submitted' ? '2026-11-17T10:00:00.000Z' : null,
    withdrawn_at: null,
    removed_by_owner_at: null,
    request_expires_at: '2026-11-30T10:00:00.000Z',
    review_expires_at: null,
    counts_now: s.review === 'submitted' && s.version === s.reviewedVersion,
  };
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
    if (path === `/plans/${PLAN}/report`) return json(route, 200, report(s));
    if (path === `/plans/${PLAN}/review-candidates`)
      return json(route, 200, {
        enabled: true,
        items: [
          {
            professional_id: PRO,
            name: 'Meera Rao',
            first_name: 'Meera',
            registration_checked_at: '2026-10-01T00:00:00.000Z',
          },
        ],
      });
    if (path === `/plans/${PLAN}/reviews` && method === 'POST') {
      s.review = 'requested';
      s.reviewedVersion = s.version;
      return json(route, 201, summary(s));
    }
    if (path === `/plans/${PLAN}/reviews`)
      return json(route, 200, { items: s.review === 'none' ? [] : [summary(s)] });
    if (path === `/plans/${PLAN}/reviews/${REVIEW}`)
      return json(route, 200, { review: summary(s), comments: [] });
    if (path === `/plan-reviews/${REVIEW}`)
      return json(route, 200, {
        review: summary(s),
        plan_title: 'Home',
        owner_first_name: 'Asha',
        scene: s.scene,
        report: report(s),
        comments: [],
      });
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

const projectMenu = async (page: Page, entry: string) => {
  await page.getByTestId('simple-top-bar').getByRole('button', { name: 'Project' }).click();
  await page.getByRole('menuitem', { name: entry }).click();
};

// The checks read the latest review state each time they open (BF-141).
const reviewValue = async (page: Page) => {
  await page.getByTestId('checks-pill').click();
  const value = page.locator('dialog[open]').getByTestId('review-line-value');
  await expect(value).toBeVisible();
  return value;
};

test.describe('Professional review (BF-141)', () => {
  test('report, request, line, reviewer workspace, lapse', async ({ page }) => {
    test.setTimeout(240_000);
    const s: Stub = {
      signedIn: false,
      scene: null,
      version: 1,
      review: 'none',
      reviewedVersion: 1,
    };
    await stubApi(page, s);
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
    mkdirSync(SHOTS, { recursive: true });

    // 2. The check report.
    await projectMenu(page, 'Check report');
    const report = page.getByTestId('check-report');
    await expect(report).toBeVisible({ timeout: 30_000 });
    await expect(report).toContainText(disclaimer);
    await expect(report.getByTestId('report-download')).toHaveText(/Download the check report/);
    await serious(page, 'check report');
    await page.screenshot({ path: join(SHOTS, 'check-report.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 3. Ask an architect to review.
    await projectMenu(page, 'Ask an architect to review');
    const ask = page.getByTestId('review-dialog');
    await expect(ask).toContainText(
      "A review is a professional's opinion on this version. It is not a building approval or a structural sign-off.",
    );
    await expect(ask).toContainText('Architect, COA registration checked on 1 October 2026');
    await serious(page, 'review dialog');
    await ask.getByTestId('review-send').click();
    await expect(ask).toContainText('Request sent to Meera.');
    await page.screenshot({ path: join(SHOTS, 'review-request.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 4. The one review line in the checks.
    await expect(await reviewValue(page)).toHaveText('Waiting for Meera');
    const checks = page.locator('dialog[open]');
    await expect(checks).not.toContainText('Geometry validated');
    await serious(page, 'checks with the review line');
    await page.keyboard.press('Escape');

    // 5. The professional submits: the line names them.
    s.review = 'submitted';
    await expect(await reviewValue(page)).toHaveText('Reviewed by Meera Rao on 17 November 2026', {
      timeout: 30_000,
    });
    await page.screenshot({ path: join(SHOTS, 'review-line.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 6. The reviewer's workspace (a stub professional session).
    const other = await page.context().newPage();
    await stubApi(other, s);
    await other.goto(`${BASE}/studio/plan/review/${REVIEW}`, { waitUntil: 'load' });
    await expect(other.getByTestId('reviewer-workspace')).toBeVisible({ timeout: 30_000 });
    await expect(other.getByTestId('check-report')).toContainText(disclaimer);
    await serious(other, 'reviewer workspace');
    await other.screenshot({ path: join(SHOTS, 'reviewer-workspace.png'), fullPage: true });
    await other.close();

    // 7. A save lapses the review.
    s.version += 1;
    await expect(await reviewValue(page)).toHaveText(
      'Out of date: you changed the plan after the review',
      { timeout: 30_000 },
    );
    await expect(page.locator('dialog[open]')).toContainText('Ask for a new review');
  });
});
