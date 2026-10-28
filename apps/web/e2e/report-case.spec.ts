import type { AdminReportCase } from '@tatva/contracts';
import { expect, test, type Page } from '@playwright/test';
import {
  aiCase,
  boardCase,
  decidedHide,
  ME,
  MESSAGE_REPORT,
  messageCase,
  PHOTO_REPORT,
  photoCase,
  PROJECT_REPORT,
  projectCase,
  SUBJECT,
  userCase,
} from './moderation-fixtures';
import { apiError, routeOps, uid, type OpsAnswer, type OpsCall } from './operations-routes';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const LINK = {
  url: 'http://127.0.0.1:4100/img/1.jpg',
  expires_at: '2099-01-01T00:00:00.000Z',
  mime: 'image/png',
  width: 1,
  height: 1,
};
const RESULT = {
  report: { id: MESSAGE_REPORT, status: 'actioned', severity: 'high', assigned_staff: null },
  moderation_action_id: uid(600),
  closed_report_ids: [MESSAGE_REPORT],
  publishing_suspended: false,
  next_report_id: uid(415),
};

/** Routes the case read, the take, the decision, the restore and file reads. */
async function routeCase(
  page: Page,
  current: () => AdminReportCase,
  decide: (c: OpsCall) => OpsAnswer = () => ({ status: 200, body: RESULT }),
) {
  return routeOps(page, (c) => {
    if (c.method === 'GET' && /^\/reports\/[0-9a-f-]+$/.test(c.path))
      return { status: 200, body: current() };
    if (c.method === 'PATCH')
      return {
        status: 200,
        body: {
          id: current().report.id,
          status: 'in_review',
          severity: 'high',
          assigned_staff: { id: ME, name: 'Meera Nair' },
        },
      };
    if (c.method === 'POST' && c.path.endsWith('/decision')) return decide(c);
    if (c.method === 'POST' && c.path === '/moderation/restore')
      return {
        status: 200,
        body: { target_type: 'portfolio_project', target_id: uid(495), status: 'published' },
      };
    if (c.method === 'GET' && c.path.startsWith('/files/')) return { status: 200, body: LINK };
    return null;
  });
}

async function open(page: Page, id: string, message = false) {
  await page.goto(`${ADMIN}/reports/${id}${message ? '?t=message' : ''}`);
  await page
    .getByRole('dialog', {
      name: message ? 'Why are you opening this conversation?' : 'Why are you opening this report?',
    })
    .getByRole('button', { name: 'Open report' })
    .click();
}

async function decideWarn(page: Page) {
  await page.getByRole('radio', { name: /^Warn/ }).check();
  await page
    .getByRole('combobox', { name: 'Reason', exact: true })
    .selectOption({ label: 'Harassment or threat' });
  await page
    .getByRole('textbox', { name: 'Note' })
    .fill('Threat of turning up at her building. Second report, see the warning.');
  await page.getByRole('button', { name: 'Save decision' }).click();
}

// ADM-26 Report case (P14 7.7). The case and every write are routed here; the API side (the
// audited read, decision rules, notices, 409) is covered by apps/api/test/admin-reports.e2e.test.ts.
test.describe('ADM-26 Report case', () => {
  test.skip(({ isMobile }) => isMobile, 'Case frames are drawn at 1280, 1024 and 900');
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

  test('Access reason first over a skeleton; Cancel returns to the queue with nothing read', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeCase(page, () => messageCase());
    await page.goto(`${ADMIN}/reports/${MESSAGE_REPORT}?t=message`);
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this conversation?' });
    await expect(
      dialog.getByText(
        'You will see the reported message and a few messages around it. Nothing else in the conversation is available.',
      ),
    ).toBeVisible();
    await expect(dialog.getByLabel('Reason')).toHaveValue('Report review');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(`${ADMIN}/reports`);
    expect(calls.filter((c) => c.path.startsWith('/reports/'))).toHaveLength(0);
  });

  test('Message report: the excerpt, the reported line, the note, history; read with the reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeCase(page, () => messageCase());
    await open(page, MESSAGE_REPORT, true);
    await expect(page.getByRole('heading', { level: 1, name: 'Report: abuse' })).toBeVisible();
    await expect(page.getByText('In review', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        'You are reading part of a private conversation. This is recorded with your name and reason.',
      ),
    ).toBeVisible();
    const transcript = page.getByRole('list', { name: 'Messages around the reported message' });
    await expect(transcript.getByRole('listitem')).toHaveCount(3);
    await expect(
      transcript.getByRole('listitem').filter({ hasText: 'reported message' }),
    ).toContainText('Reply today or I will come to your building.');
    await expect(page.getByText('Reported by a homeowner')).toBeVisible();
    await expect(
      page.getByText("The reporter's name is never shown to the person reported."),
    ).toBeVisible();
    await expect(page.getByText('Warn · harassment or threat · Sat 26 Sep 2026')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open subject' })).toHaveAttribute(
      'href',
      `/people/${SUBJECT}`,
    );
    const read = calls.find((c) => c.method === 'GET' && c.path === `/reports/${MESSAGE_REPORT}`)!;
    expect(decodeURIComponent(read.headers['x-access-reason']!)).toBe('Report review');
    await expect(page.getByRole('link', { name: 'Skip to decision' })).toHaveAttribute(
      'href',
      '#decision',
    );
  });

  test('Decision: the panel validates, the confirm says what happens and who is told, then saved', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    let current = messageCase();
    const calls = await routeCase(
      page,
      () => current,
      () => {
        current = {
          ...current,
          report: {
            ...current.report,
            status: 'actioned',
            decided_at: new Date().toISOString(),
            decided_by: { id: ME, name: 'Meera Nair' },
          },
          allowed_actions: [],
          decision: {
            action: 'warn',
            reason_code: 'abuse',
            decided_at: new Date().toISOString(),
            decided_by: { id: ME, name: 'Meera Nair' },
          },
        };
        return { status: 200, body: RESULT };
      },
    );
    await open(page, MESSAGE_REPORT, true);
    const save = page.getByRole('button', { name: 'Save decision' });
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(
      page.getByText('Choose an action, a reason and a note to continue.'),
    ).toBeVisible();
    await page.getByRole('radio', { name: /^Warn/ }).check();
    await save.click({ force: true });
    await expect(page.getByText('Add a reason. It is saved in the audit log.')).toBeVisible();
    await expect(page.getByText('Add a note of at least 10 characters.')).toBeVisible();
    await decideWarn(page);
    const dialog = page.getByRole('dialog', { name: 'Warn Rohit Bansal?' });
    await expect(
      dialog.getByText('A warning is recorded on their account. Nothing else changes.'),
    ).toBeVisible();
    await expect(
      dialog.getByText('Reporter: "We reviewed your report and took action."'),
    ).toBeVisible();
    await expect(
      dialog.getByText('Rohit Bansal: a warning with the reason, by push and in the app.'),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        'The reporter is never told what action was taken or anything about the other person.',
      ),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Send warning' }).click();
    await expect(
      page.getByText('Report closed. The reporter has been told the outcome.'),
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Outcome' })
        .getByText(/^Warn · harassment or threat · Meera Nair/),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Next report' })).toHaveAttribute(
      'href',
      `/reports/${uid(415)}`,
    );
    const post = calls.find((c) => c.path.endsWith('/decision'))!;
    expect(post.body).toEqual({
      action: 'warn',
      reason_code: 'abuse',
      note: 'Threat of turning up at her building. Second report, see the warning.',
    });
    expect(decodeURIComponent(post.headers['x-action-reason']!)).toBe(
      post.body && (post.body as { note: string }).note,
    );
  });

  test('Save failed keeps everything; already decided by a colleague shows who and Reload', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'support');
    let answer: OpsAnswer = { status: 500, body: apiError('INTERNAL_ERROR') };
    await routeCase(
      page,
      () => messageCase({ allowed_actions: ['dismiss', 'hide', 'warn'] }),
      () => answer,
    );
    await open(page, MESSAGE_REPORT, true);
    // Support: Suspend shown disabled with the role line and the helper (D-P14-29).
    await expect(page.getByRole('radio', { name: /^Suspend account/ })).toBeDisabled();
    await expect(page.getByText('Requires Ops role')).toBeVisible();
    await expect(
      page.getByText('Add a note and leave this report open for Operations.'),
    ).toBeVisible();
    await decideWarn(page);
    const dialog = page.getByRole('dialog', { name: 'Warn Rohit Bansal?' });
    await dialog.getByRole('button', { name: 'Send warning' }).click();
    await expect(
      dialog.getByText("We couldn't save the decision. Nothing was changed. Try again."),
    ).toBeVisible();
    answer = {
      status: 409,
      body: apiError('INVALID_STATE', {
        decision: {
          action: 'hide',
          decided_at: '2026-10-28T10:42:00.000Z',
          decided_by: { id: uid(90), name: 'Meera Nair' },
        },
      }),
    };
    await dialog.getByRole('button', { name: 'Send warning' }).click();
    await expect(
      page.getByText('Meera Nair decided this report at 4:12 pm: hide content.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  test('Suspend asks for the suspension reason; destructive confirm with Cancel focused', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeCase(page, () => messageCase());
    await open(page, MESSAGE_REPORT, true);
    await page.getByRole('radio', { name: /^Suspend account/ }).check();
    await page
      .getByRole('combobox', { name: 'Reason', exact: true })
      .selectOption({ label: 'Harassment or threat' });
    await page.getByRole('textbox', { name: 'Note' }).fill('Threat after a warning, ticket T-2291');
    await page.getByRole('button', { name: 'Save decision' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Suspend Rohit Bansal?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(dialog.getByText('This also closes the report.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Suspend account' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await dialog.getByLabel('Suspension reason').selectOption('abuse');
    await dialog.getByRole('button', { name: 'Suspend account' }).click();
    await expect(page.getByText('Rohit Bansal has been notified.')).toBeVisible();
    expect(calls.find((c) => c.path.endsWith('/decision'))!.body).toMatchObject({
      action: 'suspend',
      reason_code: 'abuse',
      suspension_reason_code: 'abuse',
    });
  });

  test('Project copyright: photos open in place; the copyright rule line', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeCase(page, () => projectCase());
    await open(page, PROJECT_REPORT);
    await expect(page.getByText('Wardrobe wall, Sector 56 apartment')).toBeVisible();
    await page.getByRole('button', { name: 'Photo 2 of 2' }).click();
    await expect(page.getByRole('img', { name: 'Photo 2 of 2' })).toBeVisible();
    expect(calls.some((c) => c.path === `/files/${uid(497)}`)).toBe(true);
    await page.getByRole('radio', { name: /^Hide content/ }).check();
    await page
      .getByRole('combobox', { name: 'Reason', exact: true })
      .selectOption({ label: 'Copyright upheld' });
    await expect(
      page.getByText(
        'This counts toward the copyright rule. A second upheld report suspends publishing for this professional.',
      ),
    ).toBeVisible();
  });

  test('Auto-hidden photo: the banner and dismiss restores it', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await routeCase(page, () => photoCase());
    await open(page, PHOTO_REPORT);
    await expect(page.getByText('Hidden pending review. 3 people reported this.')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Reported photo' })).toBeVisible();
    await page.getByRole('radio', { name: /^Dismiss/ }).check();
    await expect(
      page.getByText('Dismissing makes the item visible again in the same action.'),
    ).toBeVisible();
    await page
      .getByRole('combobox', { name: 'Reason', exact: true })
      .selectOption({ label: 'No breach found' });
    await page
      .getByRole('textbox', { name: 'Note' })
      .fill('Finished kitchen with a framed print. Nothing wrong.');
    await page.getByRole('button', { name: 'Save decision' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dismiss this report?' });
    await expect(dialog.getByText('The item becomes visible again.')).toBeVisible();
    await expect(dialog.getByText('The person reported: nothing.')).toBeVisible();
  });

  test('User, AI output and board reports: what each offers and why', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    let current = userCase();
    await routeCase(page, () => current);
    await open(page, current.report.id);
    await expect(page.getByRole('radio', { name: /^Hide content/ })).toBeDisabled();
    await expect(page.getByText('A user report has no content to hide.')).toBeVisible();
    current = aiCase();
    await open(page, current.report.id);
    await expect(page.getByText('AI output: room concept')).toBeVisible();
    await expect(
      page.getByText(
        'Opening this output is recorded with your name and reason. The room photo it was made from is not shown to staff.',
      ),
    ).toBeVisible();
    await expect(page.getByText('No person is reported.').first()).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Warn/ })).toBeDisabled();
    await expect(page.getByRole('link', { name: 'Open subject' })).toHaveCount(0);
    current = boardCase();
    await open(page, current.report.id);
    await expect(page.getByText('Kitchen ideas')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Photo 1 of 1' })).toBeVisible();
  });

  test('Decided hide opened later: the outcome, Restore content for Ops, not for Support', async ({
    page,
    context,
    browser,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeCase(page, () => decidedHide(projectCase()));
    await open(page, PROJECT_REPORT);
    await expect(page.getByText('Actioned', { exact: true })).toBeVisible();
    const outcome = page.getByRole('region', { name: 'Outcome' });
    await expect(outcome.getByText(/^Hide content · copyright upheld · Meera Nair/)).toBeVisible();
    await outcome.getByRole('button', { name: 'Restore content' }).click();
    const dialog = page.getByRole('dialog', { name: 'Restore this project?' });
    await dialog.getByLabel('Reason', { exact: true }).selectOption({ label: 'Appeal upheld' });
    await dialog.getByLabel('Note').fill('Dated originals supplied, ticket T-2341');
    await dialog.getByRole('button', { name: 'Restore content' }).click();
    await expect(page.getByText('Content restored.')).toBeVisible();
    expect(calls.find((c) => c.path === '/moderation/restore')!.body).toEqual({
      target_type: 'portfolio_project',
      target_id: uid(495),
      report_id: PROJECT_REPORT,
      reason_code: 'no_violation',
      note: 'Dated originals supplied, ticket T-2341',
    });

    const support = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await signInStaff(support, 'support');
    const p = await support.newPage();
    await routeCase(p, () => decidedHide(projectCase()));
    await open(p, PROJECT_REPORT);
    const restore = p.getByRole('button', { name: 'Restore content' });
    await expect(restore).toHaveAttribute('aria-disabled', 'true');
    await expect(restore).toHaveAccessibleDescription('Requires Ops role');
    await support.close();
  });

  test('Subject already suspended; case not found', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    let answer: OpsAnswer = {
      status: 200,
      body: messageCase({
        subject: {
          user_id: SUBJECT,
          name: 'Rohit Bansal',
          role: 'professional',
          status: 'suspended',
        },
        allowed_actions: ['dismiss', 'hide', 'warn'],
      }),
    };
    await routeOps(page, (c) =>
      c.method === 'GET' && c.path.startsWith('/reports/')
        ? answer
        : c.method === 'PATCH'
          ? { status: 200, body: {} }
          : null,
    );
    await open(page, MESSAGE_REPORT, true);
    await expect(page.getByText('Account suspended')).toBeVisible();
    await expect(page.getByText('This account is already suspended.')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Decision' }).getByText('Already suspended'),
    ).toBeVisible();
    answer = { status: 404, body: apiError('NOT_FOUND') };
    await open(page, uid(999));
    await expect(page.getByText('This report is not available.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to queue' })).toBeVisible();
  });

  test('Esc returns to the queue; offline disables the decision', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await routeCase(page, () => messageCase());
    await open(page, MESSAGE_REPORT, true);
    await expect(page.getByRole('heading', { level: 1, name: 'Report: abuse' })).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByRole('radio', { name: /^Warn/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save decision' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await context.setOffline(false);
    await page.locator('body').click();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(`${ADMIN}/reports`);
  });

  test('Below 1024: the case stacks with the decision last; no sideways page scroll', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await routeCase(page, () => messageCase());
    await page.setViewportSize({ width: 900, height: 900 });
    await open(page, MESSAGE_REPORT, true);
    const item = await page.getByRole('region', { name: 'Reported item' }).boundingBox();
    const decision = await page.getByRole('region', { name: 'Decision' }).boundingBox();
    expect(decision!.y).toBeGreaterThan(item!.y);
    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.win);
  });
});
