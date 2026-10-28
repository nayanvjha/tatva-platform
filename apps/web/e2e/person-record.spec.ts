import type { AdminPersonRecord } from '@tatva/contracts';
import { expect, test, type Page } from '@playwright/test';
import {
  apiError,
  FORMER,
  priya,
  PRIYA,
  rohit,
  ROHIT,
  routeOps,
  type OpsAnswer,
  type OpsCall,
} from './operations-routes';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';

/**
 * Routes the record read and the writes. `record` answers GET /users/{id}; `write` answers the
 * POSTs (default 200 with an empty object); every call is recorded with its headers.
 */
async function routeRecord(
  page: Page,
  record: () => OpsAnswer,
  write: (c: OpsCall) => OpsAnswer = () => ({ status: 200, body: {} }),
) {
  return routeOps(page, (c) => {
    if (c.method === 'GET' && /^\/users\/[0-9a-f-]+$/.test(c.path)) return record();
    if (c.method === 'POST') return write(c);
    return null;
  });
}

const ok = (r: AdminPersonRecord): OpsAnswer => ({ status: 200, body: r });

/** Opens the record with a reason (the dialog every visit starts with). */
async function open(page: Page, id: string, preset = 'Report review') {
  await page.goto(`${ADMIN}/people/${id}`);
  const dialog = page.getByRole('dialog', { name: 'Why are you opening this record?' });
  await dialog.getByLabel('Reason').selectOption(preset);
  // Forced: with Support ticket or Incident the confirm waits for a reference.
  await dialog.getByRole('button', { name: 'Open record' }).click({ force: true });
}

const SUSPEND_OK = {
  user_id: ROHIT,
  status: 'suspended',
  suspended_at: '2026-10-28T06:00:00.000Z',
  blast_radius: {
    sessions_revoked: 2,
    open_conversations: 6,
    published_projects_hidden: 4,
    public_profile_hidden: true,
  },
};

// ADM-25 Person record (P14 7.6). The record and every write are routed here; the API's rules
// (the audited read, Support's scope, 403 and 409) are covered by apps/api/test.
test.describe('ADM-25 Person record', () => {
  test.skip(({ isMobile }) => isMobile, 'Record frames are drawn at 1280 and 900');
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

  test('Access reason over a skeleton: nothing is read first; Cancel returns to People', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeRecord(page, () => ok(rohit()));
    await page.goto(`${ADMIN}/people/${ROHIT}`);
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this record?' });
    await expect(dialog).toBeVisible();
    await expect(page.getByText('Rohit Bansal')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Open record' }).click({ force: true });
    await expect(dialog.getByText('Add a reason. It is saved in the audit log.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(`${ADMIN}/people`);
    expect(calls.filter((c) => c.path.startsWith('/users/'))).toHaveLength(0);
  });

  test('Active professional: header, notice, tabs and the reason on the read', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeRecord(page, () => ok(rohit()));
    await open(page, ROHIT);
    await expect(page.getByRole('heading', { level: 1, name: 'Rohit Bansal' })).toBeVisible();
    await expect(page.getByText('Professional · account ID 0000…461')).toBeVisible();
    await expect(page.getByText('joined Tue 15 Sep 2026')).toBeVisible();
    await expect(page.getByText('Phone ending 3210')).toBeVisible();
    await expect(page.getByText('2 open reports')).toBeVisible();
    await expect(
      page.getByText('Opening this record was recorded with your reason: Report review.'),
    ).toBeVisible();
    const read = calls.find((c) => c.method === 'GET' && c.path === `/users/${ROHIT}`)!;
    expect(decodeURIComponent(read.headers['x-access-reason']!)).toBe('Report review');
    // Overview
    const account = page.getByRole('region', { name: 'Account' });
    await expect(account.getByText('Mon 5 Oct 2026, 2:14 pm')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Consents' }).getByText('Privacy notice'),
    ).toBeVisible();
    // Professional: verification with the case link, projects with Hide and Restore
    await page.getByRole('tab', { name: 'Professional' }).click();
    await expect(page.getByRole('link', { name: 'Open latest case' })).toBeVisible();
    await expect(page.getByText('Upheld copyright reports: 0.')).toBeVisible();
    const projects = page.getByRole('table', { name: 'Portfolio projects' });
    await expect(
      projects.getByRole('button', { name: 'Hide Sector 56 apartment, living room' }),
    ).toBeVisible();
    await expect(
      projects.getByRole('button', { name: 'Restore South City 2 BHK, wardrobe wall' }),
    ).toBeVisible();
    await expect(
      projects.getByRole('row', { name: /Sector 43 duplex.*Held for review/ }),
    ).toBeVisible();
    // Safety: reports and the history lines, no pills
    await page.getByRole('tab', { name: 'Safety' }).click();
    await expect(
      page
        .getByRole('table', { name: 'Reports against this person' })
        .getByRole('link', { name: 'Copyright' }),
    ).toBeVisible();
    const history = page.getByRole('region', { name: 'Moderation history' });
    await expect(
      history.getByText('Hide · copyright · project · Mon 5 Oct 2026 · Tatva (automatic)'),
    ).toBeVisible();
    await expect(
      history.getByText('Warn · abuse · message · Sat 26 Sep 2026 · Kabir Sethi'),
    ).toBeVisible();
    await expect(
      history.getByText('Warnings are recorded facts. They are not a score.'),
    ).toBeVisible();
    // Activity: counts only
    await page.getByRole('tab', { name: 'Activity' }).click();
    await expect(page.getByText('6 open, 2 closed')).toBeVisible();
    await expect(
      page.getByText('Counts only. Message content is never shown on this record.'),
    ).toBeVisible();
    // The name never reaches the URL or the title.
    expect(page.url()).toBe(`${ADMIN}/people/${ROHIT}`);
    expect(await page.title()).not.toContain('Rohit');
  });

  test("Suspend: C2 dialog with this person's counts, then the result from the server", async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    let record = rohit();
    const calls = await routeRecord(
      page,
      () => ok(record),
      (c) => {
        if (c.path.endsWith('/suspend')) {
          record = rohit({
            account: {
              ...rohit().account,
              status: 'suspended',
              suspended_at: '2026-10-03T06:00:00.000Z',
              suspension_reason_code: 'abuse',
            },
            moderation_history: [
              {
                action: 'suspend',
                reason_code: 'abuse',
                target_type: 'user',
                created_at: '2026-10-03T06:00:00.000Z',
                staff_name: 'Meera Nair',
              },
            ],
            blast_radius: { ...rohit().blast_radius, active_sessions: 0 },
          });
          return { status: 200, body: SUSPEND_OK };
        }
        return null;
      },
    );
    await open(page, ROHIT);
    await page.getByRole('button', { name: 'Suspend account' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Suspend Rohit Bansal?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(
      dialog.getByText('Their profile and 4 published projects leave every public surface.'),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        '6 open conversations stay readable for the other person. Rohit can read but not send.',
      ),
    ).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Suspend account' });
    await dialog.getByLabel('Note').fill('abuse');
    await confirm.click({ force: true });
    await expect(dialog.getByText('Choose a reason.')).toBeVisible();
    await expect(dialog.getByText('Add at least 10 characters.')).toBeVisible();
    await dialog.getByLabel('Reason', { exact: true }).selectOption('abuse');
    const note = 'Report R-1182 upheld: abusive messages to a homeowner after a warning on 26 Sep.';
    await dialog.getByLabel('Note').fill(note);
    await confirm.click();
    await expect(
      page.getByText('Rohit Bansal is suspended. They have been signed out and notified.'),
    ).toBeVisible();
    await expect(
      page.getByText('Suspended on Sat 3 Oct 2026 by Meera Nair: abuse.').first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reinstate account' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByText('No active sessions.')).toBeVisible();
    const post = calls.find((c) => c.path === `/users/${ROHIT}/suspend`)!;
    expect(post.body).toEqual({ reason_code: 'abuse', note });
    expect(decodeURIComponent(post.headers['x-action-reason']!)).toBe(note);
  });

  test('Suspend refused because a colleague acted first: the line, then Reload record', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await routeRecord(
      page,
      () => ok(rohit()),
      () => ({ status: 409, body: apiError('INVALID_STATE') }),
    );
    await open(page, ROHIT);
    await page.getByRole('button', { name: 'Suspend account' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Suspend Rohit Bansal?' });
    await dialog.getByLabel('Reason', { exact: true }).selectOption('spam');
    await dialog.getByLabel('Note').fill('Spam reports upheld, ticket T-88');
    await dialog.getByRole('button', { name: 'Suspend account' }).click();
    await expect(
      dialog.getByText('This account is already suspended. Reload to see the current state.'),
    ).toBeVisible();
    await expect(dialog.getByLabel('Note')).toHaveValue('Spam reports upheld, ticket T-88');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Reload record' })).toBeVisible();
  });

  test('Reinstate own suspension: the info line, and the API refusal explained', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const suspended = rohit({
      account: {
        ...rohit().account,
        status: 'suspended',
        suspended_at: '2026-10-03T06:00:00.000Z',
        suspension_reason_code: 'abuse',
        suspended_by_you: true,
      },
    });
    await routeRecord(
      page,
      () => ok(suspended),
      () => ({ status: 403, body: apiError('SELF_ACTION_NOT_ALLOWED') }),
    );
    await open(page, ROHIT);
    await page.getByRole('button', { name: 'Reinstate account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reinstate Rohit Bansal?' });
    await expect(
      dialog.getByText('You suspended this account. Appeals should be decided by someone else.'),
    ).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Reinstate account' }).click({ force: true });
    await expect(
      dialog.getByText(
        'Add a reason. It is saved in the audit log and the reason category is shown to the person.',
      ),
    ).toBeVisible();
    await dialog.getByLabel('Note').fill('Appeal A-0093 accepted');
    await dialog.getByRole('button', { name: 'Reinstate account' }).click();
    await expect(dialog.getByRole('alert')).toContainText('You suspended this account.');
  });

  test('Sign out everywhere: C1, then the toast', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    const calls = await routeRecord(
      page,
      () => ok(rohit()),
      (c) =>
        c.path.endsWith('/sessions/revoke')
          ? { status: 200, body: { user_id: ROHIT, sessions_revoked: 2 } }
          : null,
    );
    await open(page, ROHIT);
    await page.getByRole('button', { name: 'Sign out everywhere' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sign Rohit Bansal out of all devices?' });
    await expect(dialog.getByLabel('Reason (required)')).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('Lost phone reported, ticket T-2291');
    await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
    await expect(page.getByText('Rohit Bansal was signed out of all devices.')).toBeVisible();
    expect(calls.some((c) => c.path === `/users/${ROHIT}/sessions/revoke`)).toBe(true);
  });

  test('Show phone asks its own reason; the number shows until Hide and never reaches the URL', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeRecord(
      page,
      () => ok(rohit()),
      (c) =>
        c.path.endsWith('/reveal')
          ? { status: 200, body: { field: 'phone', value: '+919800000010' } }
          : null,
    );
    await open(page, ROHIT);
    await page.getByRole('button', { name: 'Show phone' }).click();
    const dialog = page.getByRole('dialog', { name: 'Show this phone number?' });
    await dialog.getByLabel('Reason').selectOption('Incident');
    await dialog.getByLabel('Reference', { exact: true }).fill('INC-0031');
    await dialog.getByRole('button', { name: 'Show phone' }).click();
    await expect(page.getByText('+91 98000 00010')).toBeVisible();
    await expect(page.getByText('Shown for: Incident. Recorded.')).toBeVisible();
    const reveal = calls.find((c) => c.path === `/users/${ROHIT}/reveal`)!;
    expect(reveal.body).toEqual({ field: 'phone' });
    expect(decodeURIComponent(reveal.headers['x-access-reason']!)).toBe('Incident: INC-0031');
    expect(page.url()).not.toContain('98000');
    await page.getByRole('button', { name: 'Hide' }).click();
    await expect(page.getByText('+91 98000 00010')).toHaveCount(0);
    await expect(page.getByText('Phone ending 3210')).toBeVisible();
  });

  test('Hide and Restore project, and Restore publishing, each with a C1 reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const paused = rohit({
      professional: {
        ...rohit().professional!,
        publishing_suspended_at: '2026-10-05T06:00:00.000Z',
        copyright_strikes: 2,
      },
    });
    const calls = await routeRecord(
      page,
      () => ok(paused),
      (c) => {
        if (c.path === '/moderation/hide')
          return {
            status: 200,
            body: {
              target_type: 'portfolio_project',
              target_id: (c.body as { target_id: string }).target_id,
              moderation_action_id: ROHIT,
            },
          };
        if (c.path === '/moderation/restore')
          return {
            status: 200,
            body: {
              target_type: 'portfolio_project',
              target_id: (c.body as { target_id: string }).target_id,
              status: 'published',
            },
          };
        return {
          status: 200,
          body: {
            professional_id: paused.professional!.id,
            publishing_suspended_at: null,
            copyright_strikes: 2,
          },
        };
      },
    );
    await open(page, ROHIT);
    await page.getByRole('tab', { name: 'Professional' }).click();
    await expect(
      page.getByText('Upheld copyright reports: 2. Publishing is suspended.'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Hide Sector 56 apartment, living room' }).click();
    let dialog = page.getByRole('dialog', { name: "Hide 'Sector 56 apartment, living room'?" });
    await expect(
      dialog.getByText('It leaves the public profile straight away. Rohit will be told.'),
    ).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('Report R-1160 upheld');
    await dialog.getByRole('button', { name: 'Hide project' }).click();
    await expect(page.getByText('Project hidden. Rohit has been told.')).toBeVisible();
    expect(calls.find((c) => c.path === '/moderation/hide')!.body).toEqual({
      target_type: 'portfolio_project',
      target_id: rohit().projects[0]!.id,
      reason_code: 'other',
      note: 'Report R-1160 upheld',
    });

    await page.getByRole('button', { name: 'Restore South City 2 BHK, wardrobe wall' }).click();
    dialog = page.getByRole('dialog', { name: "Restore 'South City 2 BHK, wardrobe wall'?" });
    await dialog.getByLabel('Reason (required)').fill('Report R-1160 dismissed after review');
    await dialog.getByRole('button', { name: 'Restore project' }).click();
    await expect(page.getByText('Project restored.')).toBeVisible();

    await page.getByRole('button', { name: 'Restore publishing' }).click();
    dialog = page.getByRole('dialog', { name: 'Restore publishing for Rohit Bansal?' });
    await dialog.getByLabel('Reason (required)').fill('Strikes reviewed, ticket T-31');
    await dialog.getByRole('button', { name: 'Restore publishing' }).click();
    await expect(page.getByText('Publishing restored.')).toBeVisible();
    expect(calls.find((c) => c.path.endsWith('/publishing'))!.body).toEqual({
      action: 'reinstate',
      note: 'Strikes reviewed, ticket T-31',
    });
  });

  test('Support variant: Suspend and Restore publishing disabled with "Requires Ops role"', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'support');
    const record = rohit({
      scope: 'support',
      professional: {
        ...rohit().professional!,
        latest_case: { status: 'verified' },
        publishing_suspended_at: '2026-10-05T06:00:00.000Z',
      },
    });
    await routeRecord(page, () => ok(record));
    await open(page, ROHIT, 'Support ticket');
    // Support ticket needs a reference: the dialog stays until one is given.
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this record?' });
    await dialog.getByLabel('Reference', { exact: true }).fill('T-2291');
    await dialog.getByRole('button', { name: 'Open record' }).click();
    const suspend = page.getByRole('button', { name: 'Suspend account' });
    await expect(suspend).toHaveAttribute('aria-disabled', 'true');
    await expect(suspend).toHaveAccessibleDescription('Requires Ops role');
    await expect(page.getByRole('button', { name: 'Sign out everywhere' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.getByRole('tab', { name: 'Professional' }).click();
    await expect(page.getByRole('link', { name: 'Open latest case' })).toHaveCount(0);
    const restore = page.getByRole('button', { name: 'Restore publishing' });
    await expect(restore).toHaveAttribute('aria-disabled', 'true');
    await expect(restore).toHaveAccessibleDescription('Requires Ops role');
  });

  test('Homeowner: no Professional tab; Safety with no rows says so', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await routeRecord(page, () => ok(priya()));
    await open(page, PRIYA);
    await expect(page.getByRole('heading', { level: 1, name: 'Priya Mehta' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Professional' })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Safety' }).click();
    await expect(page.getByText('No reports by or against this person.')).toBeVisible();
    await expect(page.getByText('No moderation actions.')).toBeVisible();
  });

  test('Deletion scheduled: the warning and actions disabled', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await routeRecord(page, () =>
      ok(
        priya({
          account: { ...priya().account, status: 'deletion_pending' },
          deletion: {
            status: 'pending',
            requested_at: '2026-10-03T06:00:00.000Z',
            execute_after: '2026-10-17T06:00:00.000Z',
          },
        }),
      ),
    );
    await open(page, PRIYA);
    await expect(
      page.getByText(
        'Deletion requested on Sat 3 Oct 2026. Personal data will be erased on Sat 17 Oct 2026 unless they sign in and restore.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Suspend account' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('Deleted: the minimal record, one tab, no phone and no actions', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await routeRecord(page, () =>
      ok(
        priya({
          account: {
            ...priya().account,
            id: FORMER,
            name: null,
            phone_masked: null,
            status: 'deleted',
            roles: [],
            deleted_at: '2026-09-19T06:00:00.000Z',
          },
        }),
      ),
    );
    await open(page, FORMER);
    await expect(page.getByRole('heading', { level: 1, name: 'Former member' })).toBeVisible();
    await expect(
      page.getByText('Account deleted on Sat 19 Sep 2026. Only records the law requires are kept.'),
    ).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: /Suspend|Sign out everywhere|Show phone/ }),
    ).toHaveCount(0);
  });

  test('Account no longer exists, and Load failed with Try again', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    let answer: OpsAnswer = { status: 404, body: apiError('NOT_FOUND') };
    await routeRecord(page, () => answer);
    await open(page, ROHIT);
    await expect(page.getByText('This account no longer exists.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to People' })).toBeVisible();

    answer = { status: 500, body: apiError('INTERNAL_ERROR') };
    await page.goto(`${ADMIN}/people/${PRIYA}`);
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this record?' });
    await dialog.getByLabel('Reason').selectOption('Report review');
    await dialog.getByRole('button', { name: 'Open record' }).click();
    await expect(page.getByText("We couldn't load this person.")).toBeVisible();
    answer = ok(priya());
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Priya Mehta' })).toBeVisible();
  });

  test('Offline: actions and Show phone are disabled, the record stays readable', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await routeRecord(page, () => ok(rohit()));
    await open(page, ROHIT);
    await expect(page.getByRole('heading', { level: 1, name: 'Rohit Bansal' })).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'Suspend account' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Show phone' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByText('Phone ending 3210')).toBeVisible();
    await context.setOffline(false);
  });

  test('Below 1024: the actions stack and the page never scrolls sideways', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await routeRecord(page, () => ok(rohit()));
    await page.setViewportSize({ width: 900, height: 900 });
    await open(page, ROHIT);
    const signOut = await page.getByRole('button', { name: 'Sign out everywhere' }).boundingBox();
    const suspend = await page.getByRole('button', { name: 'Suspend account' }).boundingBox();
    expect(suspend!.y).toBeGreaterThan(signOut!.y);
    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.win);
  });
});
