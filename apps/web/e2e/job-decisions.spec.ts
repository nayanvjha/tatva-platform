import { expect, type Page, test } from '@playwright/test';
import { expectNoSeriousAxe } from './ai-workspace-helpers';

// MVP-T16: the homeowner decides on a job on the web. The test server runs with SPINE_E2E=on (the
// project spine is on); the browser's API calls are answered here by a small in-memory job, so each
// decision changes what the next read returns, as the API does. CI runs it in its own step. TEST
// FIXTURES only.
const on = process.env.SPINE_E2E === 'on';
test.skip(!on, 'SPINE_E2E=on only');

const PID = '00000000-0000-4000-8000-00000000a010';
const JOB = '00000000-0000-4000-8000-00000000a021';
const MID = '00000000-0000-4000-8000-00000000a031';
const IID = '00000000-0000-4000-8000-00000000a041';
const T = '2026-12-01T06:00:00.000Z';

function world() {
  const s = { estimate: 'sent', milestone: 'submitted', issue: 'fixed', calls: [] as string[] };
  const project = () => ({
    id: JOB,
    conversation_id: '00000000-0000-4000-8000-00000000a051',
    title: 'Kitchen and living room',
    status: s.estimate === 'accepted' ? 'active' : 'proposed',
    my_side: 'homeowner',
    professional_name: 'Ankit Sharma Interiors',
    homeowner: { display_name: 'Priya Kapoor', is_former_member: false },
    design: null,
    board_id: null,
    accepted_estimate_version: s.estimate === 'accepted' ? 1 : null,
    accepted_at: s.estimate === 'accepted' ? T : null,
    closed_at: null,
    cancelled_at: null,
    cancel_code: null,
    cancel_reason: null,
    current_estimate: {
      version: 1,
      status: s.estimate,
      total_paise: 12_637_800,
      line_count: 4,
      sent_at: T,
      decided_at: s.estimate === 'sent' ? null : T,
    },
    needs_me: s.estimate === 'sent' ? ['review_estimate'] : [],
    frozen: false,
    created_at: T,
    updated_at: T,
  });
  const milestone = () => ({
    id: MID,
    milestone_key: '00000000-0000-4000-8000-00000000a032',
    seq: 1,
    title: 'Carcass fixed',
    agreed_condition: 'All base and wall carcasses fixed and levelled',
    agreed_amount_paise: null,
    planned_date: '2026-12-10',
    due_date: '2026-12-10',
    status: s.milestone,
    note: null,
    estimate_version: 1,
    started_at: T,
    submitted_at: T,
    confirmed_at: s.milestone === 'confirmed' ? T : null,
    slip: { moves: 0, days: 0 },
    evidence_count: 1,
  });
  const issue = () => ({
    id: IID,
    kind: 'snag',
    title: 'Shutter hinge loose',
    detail: 'The left shutter drops when opened.',
    severity: 'major',
    status: s.issue,
    owner: 'professional',
    raised_by: 'homeowner',
    fixed_by: 'professional',
    due_date: '2026-12-12',
    overdue: false,
    days_overdue: 0,
    milestone_id: null,
    room: null,
    location_note: null,
    resolution_note: 'Hinge replaced',
    reopen_count: s.issue === 'reopened' ? 1 : 0,
    report_photo_count: 2,
    fix_photo_count: 1,
    started_at: T,
    fixed_at: T,
    accepted_at: s.issue === 'accepted' ? T : null,
    created_at: T,
    updated_at: T,
  });
  return { s, project, milestone, issue };
}

async function route(page: Page, w: ReturnType<typeof world>) {
  await page.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const p = u.pathname.replace('/api/v1', '');
    const method = r.request().method();
    const json = (status: number, body: unknown) =>
      r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (method === 'POST') w.s.calls.push(`${p} ${r.request().postData() ?? ''}`);
    if (p === `/projects/${JOB}` && method === 'GET') return json(200, w.project());
    if (p === `/projects/${JOB}/milestones`) return json(200, { data: [w.milestone()] });
    if (p === `/projects/${JOB}/issues`)
      return json(200, { data: [w.issue()], next_cursor: null, rooms: [] });
    if (p === `/projects/${JOB}/estimates/1/accept`) {
      w.s.estimate = 'accepted';
      return json(200, w.project());
    }
    if (p === `/projects/${JOB}/milestones/${MID}/confirm`) {
      w.s.milestone = 'confirmed';
      return json(200, { ...w.milestone(), date_changes: [], evidence: [] });
    }
    if (p === `/projects/${JOB}/issues/${IID}/reopen`) {
      w.s.issue = 'reopened';
      return json(200, { ...w.issue(), photos: [], history: [] });
    }
    // Everything else (the shell's own reads) goes to the stub API.
    const res = await r.fetch({ url: `http://127.0.0.1:4100${u.pathname}${u.search}` });
    return r.fulfill({ response: res });
  });
}

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    {
      name: '__Host-tatva_member',
      value: 'e2e-spine',
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
});

test('the homeowner accepts the estimate, confirms a milestone and reopens a snag on the web', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  const w = world();
  await route(page, w);

  // From the project page, the job opens its own page.
  await page.goto(`http://localhost:3000/projects/${PID}`);
  await page.getByRole('link', { name: 'Kitchen and living room' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PID}/jobs/${JOB}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Kitchen and living room' }),
  ).toBeVisible();
  await expect(page.getByTestId('decision-estimate')).toContainText('Estimate, version 1');

  // Accept the estimate through the approval sheet (cancel first: nothing is sent).
  await page.getByRole('button', { name: 'Accept estimate' }).click();
  const sheet = page.getByRole('dialog', { name: 'Accept this estimate?' });
  await expect(sheet).toContainText('Estimate for Kitchen and living room, version 1.');
  await expect(sheet).toContainText('Priya Kapoor');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  expect(w.s.calls).toEqual([]);
  await page.getByRole('button', { name: 'Accept estimate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Accept estimate' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Estimate accepted' })).toBeVisible();
  await expect(page.getByTestId('decision-estimate')).toHaveCount(0);
  expect(w.s.calls[0]).toBe(
    `/projects/${JOB}/estimates/1/accept {"version":1,"total_paise":12637800}`,
  );

  // Confirm the milestone with the versioned wording.
  await page.getByRole('button', { name: 'Confirm milestone' }).click();
  const ms = page.getByRole('dialog', { name: 'Confirm this milestone?' });
  await expect(ms).toContainText('I confirm that Carcass fixed is done as agreed.');
  await ms.getByRole('button', { name: 'Confirm milestone' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Milestone confirmed' })).toBeVisible();
  expect(w.s.calls[1]).toBe(
    `/projects/${JOB}/milestones/${MID}/confirm {"wording_version":"milestone-confirm-v1"}`,
  );

  // Reopen the snag: the reason is required.
  await page.getByRole('button', { name: 'Reopen', exact: true }).click();
  const re = page.getByRole('dialog', { name: 'Reopen this snag?' });
  await expect(re.getByRole('button', { name: 'Reopen' })).toBeDisabled();
  await re.getByRole('textbox').fill('Still loose');
  await re.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Reopened' })).toBeVisible();
  expect(w.s.calls[2]).toBe(`/projects/${JOB}/issues/${IID}/reopen {"reason":"Still loose"}`);
  await expect(page.getByText('Nothing is waiting for you on this job.')).toBeVisible();
});

// MVP-T51: the project page and the job page (with the approval sheet open) pass axe.
test('the project and job pages pass axe (MVP-T51)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  const w = world();
  await route(page, w);
  await page.goto(`http://localhost:3000/projects/${PID}`);
  await expect(page.getByRole('link', { name: 'Kitchen and living room' })).toBeVisible();
  await expectNoSeriousAxe(page);
  await page.getByRole('link', { name: 'Kitchen and living room' }).click();
  await expect(page.getByTestId('decision-estimate')).toContainText('Estimate, version 1');
  await expectNoSeriousAxe(page);
  await page.getByRole('button', { name: 'Accept estimate' }).click();
  await expect(page.getByRole('dialog', { name: 'Accept this estimate?' })).toBeVisible();
  await expectNoSeriousAxe(page);
});
