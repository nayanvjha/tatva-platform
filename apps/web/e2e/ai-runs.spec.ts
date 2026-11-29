import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
/** The room redesign run in stub-api.ts (`aiRun(81, ...)`). */
const RUN = '00000000-0000-4000-8000-000000000081';
const OUTPUT_FILE = '00000000-0000-4000-8000-000000000091';

// MB-8 T18 (prompt 09 section 9): provenance is always visible; the output only after an access
// reason. The list comes from the stub API; the audited `include=output` read and the private file
// read are browser calls, intercepted here. The API side is covered by apps/api/test.
test.describe('AI runs (MB-8 T18)', () => {
  test('provenance is visible and the output stays hidden without a reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const outputReads: string[] = [];
    await page.route('**/api/v1/admin/ai/runs?*include=output*', (route) => {
      outputReads.push(route.request().url());
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    });
    await page.goto(`${ADMIN}/ai/runs`);
    await expect(page.getByRole('heading', { level: 1, name: 'AI runs' })).toBeVisible();
    const table = page.getByRole('table', { name: 'AI runs, newest first' });
    await expect(
      table.getByRole('row', { name: /Room redesign.*Done.*fake-image-1/ }),
    ).toBeVisible();
    await expect(
      table.getByRole('row', { name: /Room analysis.*Blocked by policy/ }),
    ).toBeVisible();

    await table.getByRole('link', { name: 'Room redesign' }).click();
    await expect(page).toHaveURL(new RegExp(`run=${RUN}`));
    const provenance = page.getByRole('region', { name: 'AI provenance' });
    await expect(provenance).toBeVisible();
    for (const text of ['Feature', 'Model', 'Prompt version', 'Region', 'Data left India']) {
      await expect(provenance.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(provenance.getByText('room_redesign@3')).toBeVisible();
    await expect(provenance.getByText('ap-south-1')).toBeVisible();
    await expect(provenance.getByText('No, stayed in India')).toBeVisible();

    const output = page.getByRole('region', { name: 'AI output' });
    await expect(output.getByText(/The output is hidden/)).toBeVisible();
    await expect(output.getByRole('img')).toHaveCount(0);

    // Opening the reason dialog and cancelling it reads nothing.
    await output.getByRole('button', { name: 'Show output' }).click();
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this Tatva AI output?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(output.getByRole('img')).toHaveCount(0);
    expect(outputReads).toHaveLength(0);
  });

  test('with a reason the output read carries X-Access-Reason and the image shows', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    let reason: string | undefined;
    await page.route('**/api/v1/admin/ai/runs?*include=output*', (route) => {
      reason = route.request().headers()['x-access-reason'];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: RUN,
              capability: 'room_redesign',
              status: 'done',
              provider: 'fake',
              model_id: 'fake-image-1',
              region: 'ap-south-1',
              prompt_version: 'room_redesign@3',
              data_left_india: false,
              attempt: 1,
              tokens_in: 1200,
              tokens_out: 300,
              images_out: 1,
              cost_paise: 120,
              latency_ms: 4200,
              error_code: null,
              created_at: '2026-10-26T09:30:00.000Z',
              finished_at: '2026-10-26T09:30:04.000Z',
              output: { concepts: [{ file_id: OUTPUT_FILE, title: 'Warm minimal' }] },
            },
          ],
          next_cursor: null,
        }),
      });
    });
    await page.route(`**/api/v1/admin/files/${OUTPUT_FILE}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          url: 'http://127.0.0.1:4100/img/ai-output.png',
          expires_at: '2099-01-01T00:00:00.000Z',
          mime: 'image/png',
          width: 1200,
          height: 630,
        }),
      }),
    );
    await page.goto(`${ADMIN}/ai/runs?run=${RUN}`);
    const output = page.getByRole('region', { name: 'AI output' });
    await output.getByRole('button', { name: 'Show output' }).click();
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this Tatva AI output?' });
    await dialog.getByRole('button', { name: 'Show output' }).click();
    await expect(output.getByRole('img', { name: 'Tatva AI output image 1' })).toBeVisible();
    await expect(output.getByText('Warm minimal')).toBeVisible();
    expect(reason).toBe(encodeURIComponent('Report review'));
    await output.getByRole('button', { name: 'Hide output' }).click();
    await expect(output.getByRole('img')).toHaveCount(0);
  });

  test('Support is not offered AI runs', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/ai/runs`);
    await expect(
      page.getByRole('heading', { level: 1, name: "You don't have access to Tatva AI runs" }),
    ).toBeVisible();
  });
});
