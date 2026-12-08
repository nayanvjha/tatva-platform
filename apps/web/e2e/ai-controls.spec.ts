import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const RUN = '00000000-0000-4000-8000-000000000081';
const REQ = '11111111-2222-4333-8444-555555555555';

// ARD 13 (prompt 13 E "Observability" and "Staff console"): the run detail, metrics, settings and
// prompts pages. Reads come from the stub API; writes and audited reads are browser calls,
// intercepted here. The API side is covered by apps/api/test.
test.describe('AI controls (ARD 13)', () => {
  test('run detail shows the steps with request ids; params need a reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const reads: string[] = [];
    await page.route('**/api/v1/admin/ai/runs/*?include=params', (route) => {
      reads.push(decodeURIComponent(route.request().headers()['x-access-reason'] ?? ''));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          run: {
            id: RUN,
            capability: 'room_redesign',
            status: 'done',
            provider: 'fake',
            model_id: 'fake-image-1',
            region: 'ap-south-1',
            prompt_version: 'room_redesign@3',
            data_left_india: false,
            attempt: 1,
            tokens_in: 1,
            tokens_out: 1,
            images_out: 2,
            cost_paise: 120,
            latency_ms: 4200,
            error_code: null,
            created_at: '2026-10-26T09:30:00.000Z',
            finished_at: '2026-10-26T09:30:04.000Z',
            parent_run_id: null,
            started_at: '2026-10-26T09:30:01.000Z',
            nonce_set: true,
            reserved_paise: 0,
            answered_model: null,
          },
          request_id: REQ,
          params: { controls: { style: 'auto' } },
          param_keys: ['controls'],
          events: [],
          outputs: [],
          links: { project_id: null, edit_ids: [], turn_ids: [], version_ids: [] },
        }),
      });
    });
    await page.goto(`${ADMIN}/ai/runs?run=${RUN}`);
    await page.getByRole('link', { name: 'Open the full run page' }).click();
    await expect(page).toHaveURL(new RegExp(`/ai/runs/${RUN}$`));
    const steps = page.getByRole('table', { name: 'Steps of this run, in order' });
    await expect(steps.getByRole('row', { name: /provider.*ok/ })).toBeVisible();
    await expect(steps.getByText(REQ).first()).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Outputs of this run' }).getByText('pending'),
    ).toBeVisible();
    const params = page.getByRole('region', { name: 'Run params' });
    await expect(params.getByText(/The params are hidden/)).toBeVisible();
    expect(reads).toHaveLength(0);
    await params.getByRole('button', { name: 'Show params' }).click();
    const dialog = page.getByRole('dialog', { name: 'Why are you opening these run params?' });
    await dialog.getByRole('button', { name: 'Show params' }).click();
    await expect(params.getByText(/"style": "auto"/)).toBeVisible();
    expect(reads[0]).toBeTruthy();
  });

  test('an unknown run shows the not found state', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ai/runs/00000000-0000-4000-8000-000000000999`);
    await expect(
      page.getByRole('heading', { name: 'This Tatva AI run was not found' }),
    ).toBeVisible();
  });

  test('metrics show computed tables and the accepted image definition', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ai/metrics?from=2026-11-01&to=2026-11-25`);
    await expect(page.getByRole('heading', { level: 1, name: 'AI metrics' })).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Latency by feature and provider' }).getByText('9.1 s'),
    ).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Failures by error code' }).getByText('PROVIDER_TIMEOUT'),
    ).toBeVisible();
    await expect(page.getByText(/accepted when it was kept/)).toBeVisible();
    await expect(page.getByText('₹324.00 of ₹15000.00 this month')).toBeVisible();
  });

  test('support is refused the AI controls pages', async ({ page, context }) => {
    await signInStaff(context, 'support');
    for (const path of ['/ai/metrics', '/ai/settings', '/ai/prompts']) {
      await page.goto(`${ADMIN}${path}`);
      await expect(
        page.getByRole('heading', { name: "You don't have access to Tatva AI controls" }),
      ).toBeVisible();
    }
  });

  test('settings: ops reads only and never sees a key', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ai/settings`);
    await expect(
      page.getByText('You can read these settings. Only a super admin can change them.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save route' })).toHaveCount(0);
    await expect(page.getByText('Not set up').first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/API_KEY|sk-/);
  });

  test('settings: super admin saves a route with a reason after the diff', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    const posts: { body: unknown; reason: string }[] = [];
    await page.route('**/api/v1/admin/ai/settings', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts.push({
        body: route.request().postDataJSON(),
        reason: decodeURIComponent(route.request().headers()['x-action-reason'] ?? ''),
      });
      return route.fulfill({ status: 204, body: '' });
    });
    await page.goto(`${ADMIN}/ai/settings`);
    const routes = page.getByRole('region', { name: 'Routes' });
    // MVP-T9: the form renders on the server. A pick made before hydration changes the select on
    // screen but not the form state, which stays on Room redesign (whose route is the one typed
    // below), so the preview showed no Room edit row (CI 7 and 8 Dec 2026). Room edit has no route,
    // so its fields come up empty once the pick has really taken; pick again until they do.
    await expect(async () => {
      await routes.getByLabel('Feature').selectOption('room_redesign');
      await routes.getByLabel('Feature').selectOption('room_edit');
      await expect(routes.getByLabel('Primary provider')).toHaveValue('', { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await routes.getByLabel('Primary provider').fill('gemini');
    await routes.getByLabel('Model id').fill('gemini-nano-banana-2.1');
    await routes.getByLabel('Region').fill('global');
    // Let the form take every value before saving, so the preview never shows a stale route.
    await expect(routes.getByLabel('Primary provider')).toHaveValue('gemini');
    await expect(routes.getByLabel('Model id')).toHaveValue('gemini-nano-banana-2.1');
    await expect(routes.getByLabel('Region')).toHaveValue('global');
    await routes.getByLabel('Region').press('Tab');
    await routes.getByRole('button', { name: 'Save route' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this Tatva AI settings change?' });
    await expect(dialog).toBeVisible();
    const diff = dialog.getByRole('table', { name: 'Change preview' });
    await expect(
      diff.getByRole('row', {
        name: /Route: Room edit.*None.*gemini gemini-nano-banana-2.1 \(global\)/,
      }),
    ).toBeVisible();
    await dialog
      .getByLabel('Reason (required)')
      .fill('OpenAI image outage, switching room_edit to gemini');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('AI settings saved')).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.reason).toContain('OpenAI image outage');
    expect(posts[0]!.body).toMatchObject({
      routes: {
        room_edit: { primary: 'gemini', model_id: 'gemini-nano-banana-2.1', region: 'global' },
      },
      allow_not_set_up: ['gemini'],
    });
  });

  test('settings: a refused save (403) says only a super admin can change it', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    await page.route('**/api/v1/admin/ai/settings', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { code: 'STAFF_ROLE_REQUIRED', message: 'x', details: {}, request_id: REQ },
            }),
          })
        : route.fallback(),
    );
    await page.goto(`${ADMIN}/ai/settings`);
    await page.getByLabel('Kill switch (stops every Tatva AI feature)').check();
    await page.getByRole('button', { name: 'Save kill switch and cap' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this Tatva AI settings change?' });
    await expect(dialog.getByRole('row', { name: /Kill switch.*Off.*On/ })).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('Incident drill');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(
      dialog.getByText('Only a super admin can change Tatva AI settings.'),
    ).toBeVisible();
  });

  test('prompts: text is readable and Make active sends prompt_activation with a reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    const posts: unknown[] = [];
    await page.route('**/api/v1/admin/ai/settings', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts.push(route.request().postDataJSON());
      return route.fulfill({ status: 204, body: '' });
    });
    await page.goto(`${ADMIN}/ai/prompts?capability=room_redesign`);
    const c3 = page.getByRole('article', { name: 'Room redesign c3' });
    await c3.getByText('System text', { exact: true }).click();
    await expect(c3.getByText('System text for c3.')).toBeVisible();
    await c3.getByRole('button', { name: 'Make active' }).click();
    const dialog = page.getByRole('dialog', { name: 'Make this prompt version active?' });
    await expect(
      dialog.getByRole('row', { name: /Active prompt: Room redesign.*c4.*c3/ }),
    ).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('Roll back to c3 after review');
    await dialog.getByRole('button', { name: 'Make active' }).click();
    await expect(page.getByText('AI settings saved')).toBeVisible();
    expect(posts).toEqual([{ prompt_activation: { capability: 'room_redesign', version: 'c3' } }]);
    await expect(
      page
        .getByRole('article', { name: 'Room redesign c4' })
        .getByRole('button', { name: 'Make active' }),
    ).toBeVisible();
  });

  test('ops sees prompts without Make active', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ai/prompts`);
    await expect(page.getByRole('article', { name: 'Room redesign c4' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Make active' })).toHaveCount(0);
  });
});
