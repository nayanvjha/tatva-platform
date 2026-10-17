import { expect, test, type Page } from '@playwright/test';
import {
  CASE_ID,
  caseFixture,
  documentFixture,
  readyCase,
  referenceFixture,
} from '../src/lib/verification-case.fixture';
import { signInStaff } from './session';
import { apiError, routeCase, routeQueue, type Call } from './verification-routes';

const ADMIN = 'http://admin.localhost:3000';
const CASE = `${ADMIN}/verifications/${CASE_ID}`;
const decoded = (c: Call, h: string) => decodeURIComponent(c.headers[h] ?? '');

/** Gives the access reason: the preset "Verification review" and Open case. */
async function openCase(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Why are you opening this case?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Open case' }).click();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Verification case');
}

const checks = (page: Page) => page.getByRole('region', { name: 'Checks', exact: true });
const bar = (page: Page) => page.getByRole('region', { name: 'Decision' });

// ST-ADM-24 in the browser. The case and its routes are answered by verification-routes.ts from
// the fixture; the real routes 7 to 12 (and that every read and reveal writes its audit row) are
// covered by apps/api/test/admin-verification.e2e.test.ts. Here each private read and reveal is
// checked to carry the reason the audit row is written with.
test.describe('ADM-24 verification case (P7 phase 2.7)', () => {
  test.describe.configure({ timeout: 60_000 });
  test.beforeEach(async ({ context, page }) => {
    await signInStaff(context, 'ops');
    await routeQueue(page);
  });

  test('Access reason first: nothing is requested before it; Cancel returns to the queue', async ({
    page,
  }) => {
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this case?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Reason' })).toHaveValue(
      'Verification review',
    );
    await expect(page.getByText('Studio Kanika Bhalla')).toHaveCount(0);
    expect(r.calls).toEqual([]);
    await dialog.getByRole('combobox', { name: 'Reason' }).selectOption('Incident');
    await dialog.getByRole('button', { name: 'Open case' }).click({ force: true });
    await expect(dialog.getByText('Add a ticket or case reference for this reason.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(`${ADMIN}/verifications`);
    expect(r.calls).toEqual([]);
  });

  test('opens with the reason: header, notices, profile, viewer read audited with the reason', async ({
    page,
  }) => {
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    await openCase(page);
    const read = r.calls.find((c) => c.path === `/verifications/${CASE_ID}`)!;
    expect(decoded(read, 'x-access-reason')).toBe('Verification review');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Studio Kanika Bhalla' }),
    ).toBeVisible();
    await expect(
      page.getByText(/^Architect · Initial · submitted Fri 2 Oct 2026, 5:00 pm · waiting/),
    ).toBeVisible();
    await expect(
      page.getByText(
        'Interim document standard (fd1-default-1). Real verifications wait for the approved standard.',
      ),
    ).toBeVisible();
    await expect(page.getByText('CA/2014/63317', { exact: true }).first()).toBeVisible();
    const viewer = page.getByRole('region', { name: 'Viewer' });
    await expect(viewer.getByRole('img', { name: 'Photo ID' })).toBeVisible();
    await expect(viewer.getByText('Page 1 of 2')).toBeVisible();
    const photo = r.calls.find((c) => c.path.startsWith('/files/'))!;
    expect(decoded(photo, 'x-access-reason')).toBe('Verification review');
    await expect(
      viewer.getByText('Each time you open a document it is recorded with your name and reason.'),
    ).toBeVisible();
    await viewer.getByRole('button', { name: 'Next document' }).click();
    await expect(
      viewer.getByText(/^Type: GST certificate · GSTIN ending 01Z5 · uploaded/),
    ).toBeVisible();
    expect(r.calls.filter((c) => c.path.startsWith('/files/'))).toHaveLength(2);
    // Verify waits for every rule; the status line says which (D-P7-11).
    await expect(bar(page).getByText('Decide every document before you verify.')).toBeVisible();
    await expect(bar(page).getByRole('button', { name: 'Verify' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('per-document decision: reason required, the sentence, saved with its recorded reason', async ({
    page,
  }) => {
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    await openCase(page);
    const gst = checks(page).getByRole('button', { name: /^Business proof: GST certificate/ });
    await gst.click();
    const control = page.getByRole('group', { name: 'Business proof: GST certificate decision' });
    await control.getByRole('radio', { name: /Needs a new copy/ }).check();
    await control.getByRole('button', { name: 'Save' }).click();
    await expect(control.getByText('Choose a reason.')).toBeVisible();
    await control
      .getByRole('combobox', { name: 'Reason (required)' })
      .selectOption('document_unreadable');
    await expect(
      control.getByText(
        'We could not read this document. Upload a clear photo or PDF showing all four corners.',
      ),
    ).toBeVisible();
    await control.getByRole('button', { name: 'Save' }).click();
    await expect(control.getByText(/^Saved \d/)).toBeVisible();
    const patch = r.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ status: 'needs_more', reason_code: 'document_unreadable' });
    expect(decoded(patch, 'x-action-reason')).toBe('Needs a new copy: Unreadable');
    await expect(checks(page).getByText('Needs a new copy', { exact: true }).first()).toBeVisible();
  });

  test('reveals: the reference phone and the GSTIN, each with its own reason, then Hide', async ({
    page,
  }) => {
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    await openCase(page);
    await checks(page)
      .getByRole('button', { name: /^Reference 2/ })
      .click();
    await checks(page).getByRole('button', { name: 'Show phone' }).click();
    const ask = page.getByRole('dialog', { name: "Show this reference's phone number?" });
    await expect(ask.getByRole('combobox', { name: 'Reason' })).toHaveValue('Reference call');
    await ask.getByRole('button', { name: 'Show phone' }).click();
    await expect(checks(page).getByText('+91 00000 04410')).toBeVisible();
    let reveal = r.calls.find((c) => c.path.endsWith('/reveal'))!;
    expect(reveal.body).toEqual({ field: 'reference_phone', reference_index: 1 });
    expect(decoded(reveal, 'x-access-reason')).toBe('Reference call');
    await checks(page).getByRole('button', { name: 'Hide' }).click();
    await expect(checks(page).getByText('+91 00000 04410')).toHaveCount(0);

    await checks(page)
      .getByRole('button', { name: /^Business proof: GST certificate/ })
      .click();
    await checks(page).getByRole('button', { name: 'Show number' }).click();
    await page
      .getByRole('dialog', { name: 'Show this ID number?' })
      .getByRole('button', { name: 'Show number' })
      .click();
    await expect(checks(page).getByText('06ABCDE1234F1Z5')).toBeVisible();
    reveal = r.calls.filter((c) => c.path.endsWith('/reveal'))[1]!;
    expect(reveal.body).toMatchObject({ field: 'id_number' });
    expect(decoded(reveal, 'x-access-reason')).toBe('Verification review');
  });

  test('reference outcome and the COA check are recorded with their reasons', async ({ page }) => {
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    await openCase(page);
    await checks(page)
      .getByRole('button', { name: /^Reference 2/ })
      .click();
    const outcome = page.getByRole('group', { name: 'Reference 2 outcome' });
    await outcome.getByRole('radio', { name: 'Confirmed' }).check();
    await outcome.getByRole('button', { name: 'Save' }).click();
    await expect(
      checks(page)
        .getByText(/^Confirmed · called/)
        .nth(1),
    ).toBeVisible();
    const ref = r.calls.find((c) => c.path.endsWith('/references/1'))!;
    expect(decoded(ref, 'x-action-reason')).toBe('Reference 2: Confirmed');
    await page
      .getByRole('group', { name: 'COA result' })
      .getByRole('radio', { name: 'Match', exact: true })
      .check();
    await checks(page).getByRole('button', { name: 'Record check' }).click();
    await expect(checks(page).getByText(/^Checked .*: match$/)).toBeVisible();
    const coa = r.calls.find((c) => c.path.endsWith('/coa-check'))!;
    expect(decoded(coa, 'x-action-reason')).toBe('COA check: Match');
  });

  test('approve: the Verify dialog, the decided bar with Next case, the queue notice', async ({
    page,
  }) => {
    const r = await routeCase(page, readyCase());
    await page.goto(CASE);
    await openCase(page);
    await expect(bar(page)).toContainText(
      '2 of 2 documents accepted · 2 of 2 references confirmed · COA: match, checked Sat 3 Oct 2026',
    );
    await bar(page).getByRole('button', { name: 'Verify' }).click();
    const dialog = page.getByRole('dialog', { name: 'Verify Studio Kanika Bhalla?' });
    await expect(dialog.getByText('Photo ID: accepted')).toBeVisible();
    await expect(dialog.getByText('References: 2 confirmed')).toBeVisible();
    await dialog.getByRole('button', { name: 'Verify professional' }).click({ force: true });
    await expect(dialog.getByText('Add a reason.')).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Reason' })
      .fill('All checks done against the documents and the COA register.');
    await dialog.getByRole('button', { name: 'Verify professional' }).click();
    await expect(bar(page).getByText(/^Verified by Meera Nair, /)).toBeVisible();
    await expect(bar(page).getByRole('link', { name: 'Next case' })).toHaveAttribute(
      'href',
      '/verifications/00000000-0000-4000-8000-000000000052',
    );
    const decision = r.calls.find((c) => c.path.endsWith('/decision'))!;
    expect(decision.body).toEqual({ outcome: 'verified' });
    expect(decoded(decision, 'x-action-reason')).toBe(
      'All checks done against the documents and the COA register.',
    );
    await expect(
      page.getByText('Decision saved. Studio Kanika Bhalla has been notified.').first(),
    ).toBeVisible();
    await bar(page).getByRole('link', { name: 'Back to queue' }).click();
    await expect(page).toHaveURL(`${ADMIN}/verifications`);
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: 'Decision saved. Studio Kanika Bhalla has been notified.' })
        .first(),
    ).toBeVisible();
  });

  test('needs more: the items with their sentences, a case reason, sent with C1', async ({
    page,
  }) => {
    const c = caseFixture({
      documents: [
        caseFixture().documents[0]!,
        documentFixture({ status: 'needs_more', reason_code: 'document_unreadable' }),
      ],
      references: [
        caseFixture().references[0]!,
        referenceFixture({ index: 1, name: 'Arvind Menon', outcome: 'unreachable' }),
      ],
      coa: { required: false, result: null, checked_on: null, checked_by_name: null },
    });
    const r = await routeCase(page, c);
    await page.goto(CASE);
    await openCase(page);
    await bar(page).getByRole('button', { name: 'Request more' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ask Studio Kanika Bhalla for more?' });
    await expect(dialog.getByText('GST certificate', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Reference 2', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Send request' }).click({ force: true });
    await expect(dialog.getByText('Choose a reason.')).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Case reason (required)' })
      .selectOption('document_unreadable');
    await dialog
      .getByRole('textbox', { name: 'Reason' })
      .fill('GST copy blurred; reference 2 did not answer twice.');
    await dialog.getByRole('button', { name: 'Send request' }).click();
    await expect(bar(page).getByText(/^Sent back by Meera Nair, /)).toBeVisible();
    const decision = r.calls.find((x) => x.path.endsWith('/decision'))!;
    expect(decision.body).toEqual({ outcome: 'needs_more', reason_code: 'document_unreadable' });
    expect(decoded(decision, 'x-action-reason')).toBe(
      'GST copy blurred; reference 2 did not answer twice.',
    );
  });

  test('reject: an alertdialog, the three validation lines, the note and the C2 reason', async ({
    page,
  }) => {
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    await openCase(page);
    await bar(page).getByRole('button', { name: 'Reject' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Reject this application?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Reject application' }).click({ force: true });
    await expect(dialog.getByText('Choose a reason.')).toBeVisible();
    await expect(dialog.getByText('Add a note. The professional will see it.')).toBeVisible();
    await expect(dialog.getByText('Add at least 10 characters.')).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Case reason (required)' })
      .selectOption('duplicate_account');
    await dialog
      .getByRole('textbox', { name: 'Note: the professional will read this (required)' })
      .fill('This business already has a verified account on Tatva.');
    await dialog
      .getByRole('textbox', { name: 'Reason for the audit log' })
      .fill('Same GSTIN as an existing verified account.');
    await dialog.getByRole('button', { name: 'Reject application' }).click();
    await expect(bar(page).getByText(/^Rejected by Meera Nair, /)).toBeVisible();
    const decision = r.calls.find((x) => x.path.endsWith('/decision'))!;
    expect(decision.body).toEqual({
      outcome: 'rejected',
      reason_code: 'duplicate_account',
      note: 'This business already has a verified account on Tatva.',
    });
    expect(decoded(decision, 'x-action-reason')).toBe(
      'Same GSTIN as an existing verified account.',
    );
  });

  test('a rule the server names (422) shows in the dialog and keeps the reason', async ({
    page,
  }) => {
    await routeCase(page, readyCase(), (c) =>
      c.path.endsWith('/decision') ? { status: 422, body: apiError('COA_CHECK_REQUIRED') } : null,
    );
    await page.goto(CASE);
    await openCase(page);
    await bar(page).getByRole('button', { name: 'Verify' }).click();
    const dialog = page.getByRole('dialog', { name: 'Verify Studio Kanika Bhalla?' });
    await dialog
      .getByRole('textbox', { name: 'Reason' })
      .fill('All checks done against the documents.');
    await dialog.getByRole('button', { name: 'Verify professional' }).click();
    await expect(
      dialog.getByText('Record a COA match before you verify an architect.'),
    ).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Reason' })).toHaveValue(
      'All checks done against the documents.',
    );
  });

  test('Colleague decided first: a warning with who and when, no bar, read-only controls', async ({
    page,
  }) => {
    await routeCase(page, readyCase(), (c) =>
      c.path.endsWith('/decision')
        ? {
            status: 409,
            body: apiError('INVALID_STATE', {
              reason: 'already_decided',
              status: 'verified',
              decided_by: 'Kabir Sethi',
              decided_at: '2026-10-03T07:12:00Z',
            }),
          }
        : null,
    );
    await page.goto(CASE);
    await openCase(page);
    await bar(page).getByRole('button', { name: 'Verify' }).click();
    const dialog = page.getByRole('dialog', { name: 'Verify Studio Kanika Bhalla?' });
    await dialog.getByRole('textbox', { name: 'Reason' }).fill('All checks done.');
    await dialog.getByRole('button', { name: 'Verify professional' }).click();
    await expect(
      page.getByText('This case was already decided by Kabir Sethi at 12:42 pm.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await expect(checks(page).getByText('Read-only. Reload to see the decision.')).toBeVisible();
  });

  test('Decided, read-only: who decided and why, nothing selected, no bar', async ({ page }) => {
    const done = readyCase({
      status: 'verified',
      decided: { name: 'Priya Nair', at: '2026-10-03T07:12:00Z' },
      decision_reason: 'All checks done against the documents and the COA register.',
      references: readyCase().references.map((x) => ({
        ...x,
        name: null,
        phone_last4: null,
        erased_at: '2026-10-03T07:12:00Z',
      })),
    });
    await routeCase(page, done);
    await page.goto(CASE);
    await openCase(page);
    await expect(page.getByText('Verified by Priya Nair, Sat 3 Oct 2026, 12:42 pm')).toBeVisible();
    await expect(
      page.getByText('Reason: All checks done against the documents and the COA register.'),
    ).toBeVisible();
    await expect(page.getByText('Select a document to view it.')).toBeVisible();
    await expect(
      page.getByText('Opening a document on a decided case is still a recorded read.'),
    ).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await expect(
      checks(page).getByText('Confirmed · contact details erased on Sat 3 Oct 2026').first(),
    ).toBeVisible();
    await expect(checks(page).getByRole('button', { name: 'Show phone' })).toHaveCount(0);
  });

  test('Offline: documents do not open and the bar says to reconnect', async ({
    page,
    context,
  }) => {
    await routeCase(page, caseFixture());
    await page.goto(CASE);
    await openCase(page);
    await context.setOffline(true);
    await expect(bar(page).getByText('Reconnect to decide.')).toBeVisible();
    await page
      .getByRole('region', { name: 'Viewer' })
      .getByRole('button', { name: 'Next document' })
      .click();
    await expect(
      page.getByText("You're offline. Documents can't be opened until you reconnect."),
    ).toBeVisible();
    await context.setOffline(false);
  });

  test('Session ended during review: the draft is kept and sign-in comes back here', async ({
    page,
  }) => {
    await routeCase(page, caseFixture(), (c) =>
      c.method === 'PATCH'
        ? { status: 401, body: apiError('SESSION_EXPIRED', { reason: 'idle' }) }
        : null,
    );
    await page.goto(CASE);
    await openCase(page);
    await checks(page)
      .getByRole('button', { name: /^Business proof: GST certificate/ })
      .click();
    const control = page.getByRole('group', { name: 'Business proof: GST certificate decision' });
    await control.getByRole('radio', { name: /^Accept/ }).check();
    await control.getByRole('button', { name: 'Save' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sign in again to continue' });
    await expect(
      dialog.getByText(
        'Your session ended. Your selections, notes and reason text are kept. You will be asked for the access reason again.',
      ),
    ).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `/login?ended=idle&next=%2Fverifications%2F${CASE_ID}`,
    );
    const kept = await page.evaluate(
      (id) => sessionStorage.getItem(`tatva.admin.verification.draft.${id}`),
      CASE_ID,
    );
    expect(JSON.parse(kept!)).toMatchObject({
      documents: { [caseFixture().documents[1]!.id]: { outcome: 'accepted' } },
    });
  });
});

test.describe('ADM-24 for support (D-P7-39)', () => {
  test('Support, forbidden: no case data is requested', async ({ page, context }) => {
    await signInStaff(context, 'support');
    const r = await routeCase(page, caseFixture());
    await page.goto(CASE);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Verification cases require the Ops role.' }),
    ).toBeVisible();
    expect(r.calls).toEqual([]);
  });
});
