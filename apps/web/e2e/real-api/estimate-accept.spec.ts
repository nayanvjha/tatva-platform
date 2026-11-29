import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { query } from './db';
import { PHONES, bearerMember } from './helpers';

/**
 * W0.07 flow 3, estimate accept (D-PR1-12): a verified professional sends a priced estimate in the
 * homeowner's conversation and the homeowner accepts the total they were shown. Both sign in as
 * the phone app does (bearer sessions): the project record and conversation routes take no web
 * cookie and the web has no estimate screen yet (register 5), so this flow drives the real API
 * without a browser page. Checked in project_estimates and projects, and read again by the professional.
 * AC-08 (one approvals row and one audit_log row per acceptance) waits on W0.04's approval record.
 */
test('the homeowner accepts the estimate a professional sent', async ({ request }, info) => {
  test.skip(info.project.name !== 'real-api', 'desktop only');
  const ho = await bearerMember(request, PHONES.estimateOwner, 'Asha Homeowner', 'homeowner');
  const pro = await bearerMember(request, PHONES.estimatePro, 'Ravi Builder', 'professional');
  const [cat] = await query<{ id: string }>(`SELECT id FROM categories WHERE slug = 'carpenters'`);
  const self = await pro.ok<{ id: string }>(201, 'POST', '/professionals/me', {
    primary_category_id: cat!.id,
  });
  // Verification is a staff decision; it is recorded directly, as the API e2e kit does.
  await query(
    `UPDATE professionals SET verification_status = 'verified', verified_at = now() WHERE id = $1`,
    [self.id],
  );

  // The homeowner writes first; the professional answers and opens a project with an estimate.
  const started = await ho.ok<{ conversation: { id: string } }>(201, 'POST', '/conversations', {
    professional_id: self.id,
    first_message: { body: 'Hello, can you quote for our kitchen?', client_msg_id: randomUUID() },
  });
  const conv = started.conversation.id;
  await pro.ok(201, 'POST', `/conversations/${conv}/messages`, {
    body: 'Happy to help with this.',
    client_msg_id: randomUUID(),
  });
  const project = await pro.ok<{ id: string }>(201, 'POST', `/conversations/${conv}/projects`, {
    title: 'Kitchen',
  });
  await pro.ok(200, 'PUT', `/projects/${project.id}/estimates/draft`, {
    lines: [
      {
        room: 'Kitchen',
        kind: 'item',
        label: 'Base cabinets',
        quantity: 2,
        unit: 'running_ft',
        rate_paise: 50_000,
        spec: null,
        source: null,
      },
    ],
    payment_terms: 'Half before work starts, half at handover.',
    gst_mode: null,
    gst_rate_percent: null,
  });
  const sent = await pro.ok<{ version: number; total_paise: number }>(
    200,
    'POST',
    `/projects/${project.id}/estimates/draft/send`,
    {},
  );
  expect(sent.version).toBe(1);

  // A total that is not the one sent is refused; the one sent is accepted.
  const stale = await ho.ok<{ error: { code: string } }>(
    409,
    'POST',
    `/projects/${project.id}/estimates/1/accept`,
    {
      version: 1,
      total_paise: Number(sent.total_paise) + 1,
    },
  );
  expect(stale.error.code).toBe('ESTIMATE_STALE');
  const accepted = await ho.ok(200, 'POST', `/projects/${project.id}/estimates/1/accept`, {
    version: 1,
    total_paise: Number(sent.total_paise),
  });
  expect(accepted).toMatchObject({ status: 'active', accepted_estimate_version: 1 });

  // Stored: the estimate row, the project row and one acceptance card.
  expect(
    await query(
      `SELECT version, status::text AS status, decided_by_user_id FROM project_estimates
        WHERE project_id = $1 ORDER BY version`,
      [project.id],
    ),
  ).toEqual([{ version: 1, status: 'accepted', decided_by_user_id: ho.userId }]);
  const [row] = await query<{ status: string; accepted_estimate_version: number }>(
    `SELECT status::text AS status, accepted_estimate_version FROM projects WHERE id = $1`,
    [project.id],
  );
  expect(row).toEqual({ status: 'active', accepted_estimate_version: 1 });
  // A second read by the professional sees the same acceptance.
  const asPro = await pro.ok(200, 'GET', `/projects/${project.id}`);
  expect(asPro).toMatchObject({ status: 'active', accepted_estimate_version: 1 });
});
