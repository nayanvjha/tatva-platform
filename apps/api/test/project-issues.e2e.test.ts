import { randomUUID } from 'node:crypto';
import {
  AdminOverdueIssueList,
  AdminProjectRecord,
  Estimate,
  HEADER,
  IssueDetail,
  IssueList,
  MessageList,
  MilestoneList,
  PlanDetail,
  Project,
  type ProjectEventCardPayload,
} from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { setWebSignin, webSignIn, webWrite, WEB_ORIGIN } from './web-member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Scenario 2 W4.01 snag list (PR-3). Either side raises a snag with photos on an active job and names
 * its owner; only the owner starts and fixes it (a snag needs a fix photo); only the other side
 * accepts or reopens it. Overdue is worked out in India time. Strangers read NOT_FOUND; a blocked pair
 * is frozen. AC-01 to AC-08; AC-09 (erasure) is in apps/worker/test/deletion-diff.test.ts.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let pro: Member & { proId: string };
let strangerHo: Member;
let conv: string;
let supportCookie: string;

const server = () => h.app.getHttpServer();
const err = (res: { body: unknown }) => errorOf(res.body);
const DRAWS = { [HEADER.messageKinds]: 'brief,document,project_event' };
const API = '/api/v1';

const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

const call = (
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  token: string,
  body?: object,
) => {
  const r = request(server())[method](`${API}${path}`).set(bearer(token)).set(DRAWS);
  return body === undefined ? r : r.send(body);
};

async function day(n: number): Promise<string> {
  const [r] = await h.db.sql<{ d: string }[]>`
    SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date + ${n}::int, 'YYYY-MM-DD') AS d`;
  return r!.d;
}

async function photo(owner: string, purpose = 'project_evidence') {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       upload_completed_at)
    VALUES (${owner}, ${purpose}::file_purpose, ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg',
            2000, 'clean', now())
    RETURNING id`;
  return f!.id;
}

/** An active job: one line, one milestone, accepted. */
async function active(): Promise<{ project: Project; milestoneId: string }> {
  const project = Project.parse(
    (
      await call('post', `/conversations/${conv}/projects`, pro.token, { title: 'Kitchen' }).expect(
        201,
      )
    ).body,
  );
  await call('put', `/projects/${project.id}/estimates/draft`, pro.token, {
    lines: [
      {
        room: 'Kitchen',
        kind: 'item',
        label: 'Base cabinets',
        quantity: 2,
        unit: 'nos',
        rate_paise: 50_000,
        spec: null,
        source: null,
      },
    ],
    payment_terms: 'Half before work starts, half at handover.',
    gst_mode: null,
    gst_rate_percent: null,
    milestones: [{ title: 'Shutters fitted', planned_date: await day(10) }],
  }).expect(200);
  const v1 = Estimate.parse(
    (await call('post', `/projects/${project.id}/estimates/draft/send`, pro.token, {}).expect(200))
      .body,
  );
  await call('post', `/projects/${project.id}/estimates/1/accept`, ho.token, {
    version: 1,
    total_paise: v1.total_paise,
  }).expect(200);
  const ms = MilestoneList.parse(
    (await call('get', `/projects/${project.id}/milestones`, ho.token).expect(200)).body,
  ).data;
  return { project, milestoneId: ms[0]!.id };
}

async function snag(pid: string, over: object = {}, token = ho.token, owner = ho.userId) {
  return call('post', `/projects/${pid}/issues`, token, {
    kind: 'snag',
    title: 'Shutter hinge loose',
    detail: 'The left shutter drops when opened.',
    severity: 'major',
    owner: 'professional',
    due_date: await day(3),
    location_note: 'Kitchen, left wall',
    file_ids: [await photo(owner), await photo(owner)],
    ...over,
  });
}

const act = (pid: string, iid: string, action: string, token: string, body: object = {}) =>
  call('post', `/projects/${pid}/issues/${iid}/${action}`, token, body);

/** MVP-T16: a web member session for an existing test member (same user, signed in on the web). */
async function webOf(m: { userId: string }) {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${m.userId}`;
  return webSignIn(h, u!.phone.slice(3));
}

async function fixed(pid: string, iid: string) {
  await act(pid, iid, 'start', pro.token).expect(200);
  await act(pid, iid, 'fix', pro.token, {
    resolution_note: 'Hinge replaced',
    file_ids: [await photo(pro.userId)],
  }).expect(200);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9205');
  ho = await k.homeowner('Priya Kapoor', 'homeowner');
  strangerHo = await k.homeowner('Sanjana Iyer', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  await setting('features.project_record', { enabled: true });
  await h.db
    .sql`UPDATE settings SET value = value || '{"project_create_per_day":100}'::jsonb WHERE key = 'limits.rate'`;
  conv = (await k.enquire(ho.token, pro.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${conv}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
    .expect(201);
  supportCookie = await staffSession(h, 'w401-support@tatva.test', 'support');
}, 60_000);

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.db
    .sql`UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
          WHERE status IN ('proposed', 'active')`;
});

describe('raising a snag', () => {
  it('AC-01: two photos, owner the professional; a card and a notice reach the professional', async () => {
    const { project } = await active();
    const res = await snag(project.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const s = IssueDetail.parse(res.body);
    expect(s).toMatchObject({
      status: 'open',
      owner: 'professional',
      raised_by: 'homeowner',
      report_photo_count: 2,
      fix_photo_count: 0,
      overdue: false,
    });
    expect(s.photos.map((p) => p.role)).toEqual(['report', 'report']);
    const rows = await h.db
      .sql`SELECT 1 FROM project_evidence WHERE issue_id = ${s.id} AND role = 'report'`;
    expect(rows).toHaveLength(2);
    const msgs = MessageList.parse(
      (await request(server()).get(`${CONV}/${conv}/messages`).set(bearer(pro.token)).set(DRAWS))
        .body,
    );
    const cards = msgs.data
      .map((m) => m.project_event)
      .filter((c): c is ProjectEventCardPayload => c?.kind === 'issue_raised');
    expect(cards.some((c) => c.issue_id === s.id && c.issue_title === 'Shutter hinge loose')).toBe(
      true,
    );
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-96'
         AND deep_link = ${`/record/${project.id}/issues/${s.id}`}`;
    expect(n!.n).toBe(1);
  });

  it('AC-04: an owner who is not one of the two sides is refused; no row is written', async () => {
    const { project } = await active();
    const res = await snag(project.id, { owner: strangerHo.userId });
    expect(res.status).toBe(400);
    expect(err(res).code).toBe('VALIDATION_FAILED');
    expect(
      await h.db.sql`SELECT 1 FROM project_issues WHERE project_id = ${project.id}`,
    ).toHaveLength(0);
  });

  it('refuses a snag with no photo, a past due date, and a photo that is not the caller own', async () => {
    const { project } = await active();
    expect((await snag(project.id, { file_ids: [] })).status).toBe(400);
    const past = await snag(project.id, { due_date: await day(-1) });
    expect(JSON.stringify(err(past).details)).toContain('date_in_past');
    const theirs = await snag(project.id, { file_ids: [await photo(pro.userId)] });
    expect(JSON.stringify(err(theirs).details)).toContain('file_not_allowed');
    const purpose = await snag(project.id, { file_ids: [await photo(ho.userId, 'message')] });
    expect(JSON.stringify(err(purpose).details)).toContain('file_not_allowed');
    expect(
      await h.db.sql`SELECT 1 FROM project_issues WHERE project_id = ${project.id}`,
    ).toHaveLength(0);
  });

  it('AC-07: a phone number in the detail is BLOCKED_TEXT and is not echoed', async () => {
    const { project } = await active();
    const res = await snag(project.id, { detail: 'Call me on 98765 43210 about it' });
    expect(res.status).toBe(422);
    expect(err(res).code).toBe('BLOCKED_TEXT');
    expect(JSON.stringify(res.body)).not.toContain('98765');
  });

  it('pins a room of the linked plan, and refuses a room the plan does not have', async () => {
    await setting('features.plan_studio', { enabled: true });
    const { project } = await active();
    const scene = applyPlanCommands(createBlankPlan('Snag flat'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 4_000,
        h_mm: 3_000,
        name: 'Kitchen',
        room_type: 'kitchen',
      },
    ]);
    const plan = PlanDetail.parse((await call('post', '/plans', ho.token, { scene })).body);
    const [home] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${ho.userId}, 'Snag home') RETURNING id`;
    await h.db.sql`UPDATE home_plans SET project_id = ${home!.id} WHERE id = ${plan.id}`;
    await h.db.sql`UPDATE projects SET home_project_id = ${home!.id} WHERE id = ${project.id}`;
    const list = IssueList.parse(
      (await call('get', `/projects/${project.id}/issues`, ho.token).expect(200)).body,
    );
    const kitchen = list.rooms.find((r) => r.name === 'Kitchen');
    expect(kitchen).toBeDefined();
    const pinned = await snag(project.id, {
      location_note: undefined,
      plan_id: kitchen!.plan_id,
      plan_version: kitchen!.plan_version,
      plan_room_id: kitchen!.plan_room_id,
    });
    expect(pinned.status, JSON.stringify(pinned.body)).toBe(201);
    expect(IssueDetail.parse(pinned.body).room?.name).toBe('Kitchen');
    const wrong = await snag(project.id, {
      location_note: undefined,
      plan_id: kitchen!.plan_id,
      plan_version: kitchen!.plan_version,
      plan_room_id: 'no-such-room',
    });
    expect(JSON.stringify(err(wrong).details)).toContain('not_in_plan');
  });
});

describe('the state machine', () => {
  it('AC-02: Mark fixed with no fix photo is refused and the snag stays in progress', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    await act(project.id, s.id, 'start', pro.token).expect(200);
    const res = await act(project.id, s.id, 'fix', pro.token, { resolution_note: 'Done' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(err(res).details)).toContain('fix_photo_required');
    const [row] = await h.db.sql<
      { status: string }[]
    >`SELECT status FROM project_issues WHERE id = ${s.id}`;
    expect(row!.status).toBe('in_progress');
  });

  it('AC-05: the homeowner reopens with a reason; reopen_count is 1 and the professional is told', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    await fixed(project.id, s.id);
    const short = await act(project.id, s.id, 'reopen', ho.token, { reason: 'No' });
    expect(short.status).toBe(400);
    const res = IssueDetail.parse(
      (await act(project.id, s.id, 'reopen', ho.token, { reason: 'Still loose' }).expect(200)).body,
    );
    expect(res).toMatchObject({ status: 'reopened', reopen_count: 1, fix_photo_count: 1 });
    expect(res.history.map((x) => x.to)).toEqual(['open', 'in_progress', 'fixed', 'reopened']);
    expect(res.history.at(-1)?.reason).toBe('Still loose');
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-98'`;
    expect(n!.n).toBeGreaterThanOrEqual(1);
    // The owner starts again, fixes, and the homeowner accepts; an accepted snag does not move.
    await fixed(project.id, s.id);
    const done = IssueDetail.parse(
      (await act(project.id, s.id, 'accept', ho.token).expect(200)).body,
    );
    expect(done.status).toBe('accepted');
    await act(project.id, s.id, 'accept', ho.token).expect(200);
    expect((await act(project.id, s.id, 'reopen', ho.token, { reason: 'Again' })).status).toBe(409);
  });

  it('only the owner starts and fixes; the fixer cannot accept or reopen their own fix', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    expect(err(await act(project.id, s.id, 'start', ho.token)).details).toMatchObject({
      reason: 'not_owner',
    });
    await fixed(project.id, s.id);
    expect(err(await act(project.id, s.id, 'accept', pro.token)).details).toMatchObject({
      reason: 'own_fix',
    });
    expect((await act(project.id, s.id, 'reopen', pro.token, { reason: 'Not mine' })).status).toBe(
      409,
    );
  });

  it('the raiser edits an open snag; nobody else can, and not once it started', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    expect(
      (
        await call('patch', `/projects/${project.id}/issues/${s.id}`, pro.token, {
          severity: 'minor',
        })
      ).status,
    ).toBe(409);
    const edited = IssueDetail.parse(
      (
        await call('patch', `/projects/${project.id}/issues/${s.id}`, ho.token, {
          severity: 'critical',
          owner: 'homeowner',
        }).expect(200)
      ).body,
    );
    expect(edited).toMatchObject({ severity: 'critical', owner: 'homeowner' });
    await act(project.id, s.id, 'start', ho.token).expect(200);
    expect(
      (await call('patch', `/projects/${project.id}/issues/${s.id}`, ho.token, { title: 'Other' }))
        .status,
    ).toBe(409);
  });

  it('an issue on a submitted milestone holds it back until the issue is accepted', async () => {
    const { project, milestoneId } = await active();
    await call(
      'post',
      `/projects/${project.id}/milestones/${milestoneId}/start`,
      pro.token,
      {},
    ).expect(200);
    await call('post', `/projects/${project.id}/milestones/${milestoneId}/submit`, pro.token, {
      note: 'Fitted',
    }).expect(200);
    const s = IssueDetail.parse((await snag(project.id, { milestone_id: milestoneId })).body);
    const status = async () =>
      (
        await h.db.sql<
          { status: string }[]
        >`SELECT status FROM project_milestones WHERE id = ${milestoneId}`
      )[0]!.status;
    expect(await status()).toBe('issue_raised');
    await fixed(project.id, s.id);
    await act(project.id, s.id, 'accept', ho.token).expect(200);
    expect(await status()).toBe('submitted');
  });

  it('a second snag nudge the same day is RATE_LIMITED', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    await fixed(project.id, s.id);
    await call('post', `/projects/${project.id}/nudge`, pro.token, { issue_id: s.id }).expect(204);
    const again = await call('post', `/projects/${project.id}/nudge`, pro.token, {
      issue_id: s.id,
    });
    expect(again.status).toBe(429);
    expect(err(again).code).toBe('RATE_LIMITED');
  });
});

describe('who can see and act', () => {
  it('AC-03: a stranger reads NOT_FOUND on the list, the snag and every action', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    expect((await call('get', `/projects/${project.id}/issues`, strangerHo.token)).status).toBe(
      404,
    );
    expect(
      (await call('get', `/projects/${project.id}/issues/${s.id}`, strangerHo.token)).status,
    ).toBe(404);
    for (const a of ['start', 'fix', 'accept']) {
      expect((await act(project.id, s.id, a, strangerHo.token)).status).toBe(404);
    }
    const raise = await snag(project.id, {}, strangerHo.token, strangerHo.userId);
    expect(raise.status).toBe(404);
  });

  it('AC-06: a snag due yesterday is overdue on the list and in the staff list (ADM-PR-02)', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    await h.db
      .sql`UPDATE project_issues SET due_date = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1
                    WHERE id = ${s.id}`;
    const overdue = IssueList.parse(
      (await call('get', `/projects/${project.id}/issues?filter=overdue`, pro.token).expect(200))
        .body,
    );
    expect(overdue.data.map((i) => i.id)).toEqual([s.id]);
    expect(overdue.data[0]).toMatchObject({ overdue: true, days_overdue: 1 });
    const open = IssueList.parse(
      (await call('get', `/projects/${project.id}/issues?filter=resolved`, ho.token).expect(200))
        .body,
    );
    expect(open.data).toHaveLength(0);
    const staff = await request(server())
      .get(`${API}/admin/projects/overdue-issues`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', supportCookie)
      .set('X-Access-Reason', encodeURIComponent('Overdue review'));
    expect(staff.status, JSON.stringify(staff.body)).toBe(200);
    const list = AdminOverdueIssueList.parse(staff.body);
    expect(list.data.find((i) => i.id === s.id)).toMatchObject({
      project_id: project.id,
      owner: 'professional',
      days_overdue: 1,
    });
    const [a] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'project.overdue_issues_view'`;
    expect(a!.n).toBeGreaterThanOrEqual(1);
    const noReason = await request(server())
      .get(`${API}/admin/projects/overdue-issues`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', supportCookie);
    expect(noReason.status).toBe(400);
    // The staff record of the job carries the snag with its history, no photos.
    const rec = AdminProjectRecord.parse(
      (
        await request(server())
          .get(`${API}/admin/projects/${project.id}`)
          .set('Origin', ADMIN_ORIGIN)
          .set('Cookie', supportCookie)
          .set('X-Access-Reason', encodeURIComponent('Overdue review'))
          .expect(200)
      ).body,
    );
    expect(rec.issues.map((i) => i.id)).toEqual([s.id]);
    expect(rec.issues[0]!.history[0]).toMatchObject({ kind: 'issue_raised', to: 'open' });
  });

  it('AC-08: a blocked pair cannot raise a snag (PROJECT_STATE frozen); the list still reads', async () => {
    const { project } = await active();
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ho.userId}, ${pro.userId})`;
    try {
      const res = await snag(project.id);
      expect(res.status).toBe(409);
      expect(err(res).details).toMatchObject({ reason: 'frozen' });
      await call('get', `/projects/${project.id}/issues`, ho.token).expect(200);
    } finally {
      await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${ho.userId}`;
    }
  });

  it('either person may report the job; a stranger may not', async () => {
    const { project } = await active();
    const res = await request(server())
      .post(`${API}/reports`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({
        target_type: 'project',
        target_id: project.id,
        reason: 'fake',
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [r] = await h.db.sql<{ subject_user_id: string }[]>`
      SELECT subject_user_id FROM reports WHERE target_type = 'project' AND target_id = ${project.id}`;
    expect(r!.subject_user_id).toBe(pro.userId);
    const stranger = await request(server())
      .post(`${API}/reports`)
      .set(bearer(strangerHo.token))
      .set('Idempotency-Key', randomUUID())
      .send({ target_type: 'project', target_id: project.id, reason: 'fake' });
    expect(stranger.status).toBe(404);
  });

  it('switch off: every issue route answers NOT_FOUND', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    await setting('features.project_record', { enabled: false });
    try {
      expect((await call('get', `/projects/${project.id}/issues`, ho.token)).status).toBe(404);
      expect((await call('get', `/projects/${project.id}/issues/${s.id}`, ho.token)).status).toBe(
        404,
      );
      expect((await act(project.id, s.id, 'start', pro.token)).status).toBe(404);
    } finally {
      await setting('features.project_record', { enabled: true });
    }
  });
});

describe('MVP-T16: the homeowner accepts or reopens a fixed issue from the web session', () => {
  it('reopens with a reason, then accepts the next fix; a stranger is refused', async () => {
    await setWebSignin(h, true);
    const { project } = await active();
    const raised = await snag(project.id);
    expect(raised.status).toBe(201);
    const s = IssueDetail.parse(raised.body);
    await fixed(project.id, s.id);
    const base = `/api/v1/projects/${project.id}/issues/${s.id}`;
    const stranger = await webOf(strangerHo);
    expect(
      err(await webWrite(h, stranger, 'post', `${base}/accept`).send({}).expect(404)).code,
    ).toBe('NOT_FOUND');
    const web = await webOf(ho);
    await request(server())
      .post(`${base}/reopen`)
      .set('Cookie', web.cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ reason: 'Still loose' })
      .expect(403);
    const reopened = IssueDetail.parse(
      (await webWrite(h, web, 'post', `${base}/reopen`).send({ reason: 'Still loose' }).expect(200))
        .body,
    );
    expect(reopened).toMatchObject({ status: 'reopened', reopen_count: 1 });
    await fixed(project.id, s.id);
    const accepted = IssueDetail.parse(
      (await webWrite(h, web, 'post', `${base}/accept`).send({}).expect(200)).body,
    );
    expect(accepted.status).toBe('accepted');
    const phone = IssueDetail.parse(
      (await call('get', `/projects/${project.id}/issues/${s.id}`, ho.token).expect(200)).body,
    );
    expect(phone.status).toBe('accepted');
    await setWebSignin(h, false);
  });
});
