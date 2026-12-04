import { randomUUID } from 'node:crypto';
import {
  AdminProjectRecord,
  Estimate,
  HEADER,
  HandoverSummary,
  IssueDetail,
  MessageList,
  Project,
  ProjectClosure,
  ProjectExport,
  type ProjectEventCardPayload,
} from '@tatva/contracts';
import { HANDOVER_ACCEPT_WORDING_VERSION, MILESTONE_CONFIRM_WORDING_VERSION } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Scenario 2 W4.03 controlled job closure (PR-3). The homeowner accepts handover once every line is
 * checked, every snag accepted and every milestone confirmed; the server writes one approvals row
 * (subject_kind handover), sets closed with closed_at, posts a card and NTF-41, and the conversation is
 * free for a new job. Closed is final and read only through every write route; the pack still works.
 * The DB freeze is in packages/db/src/project-record.test.ts; erasure in
 * apps/worker/test/deletion-diff.test.ts.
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
const WORDING = { wording_version: HANDOVER_ACCEPT_WORDING_VERSION };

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

async function photo(owner: string) {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       upload_completed_at)
    VALUES (${owner}, 'project_evidence', ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg',
            2000, 'clean', now())
    RETURNING id`;
  return f!.id;
}

const LINE = { kind: 'item', unit: 'nos', spec: null, source: null } as const;

async function sendAndAccept(pid: string, version: number): Promise<Estimate> {
  const sent = Estimate.parse(
    (
      await call(
        'post',
        `/projects/${pid}/estimates/draft/send`,
        pro.token,
        version > 1 ? { change_reason: 'Changed on site after measuring' } : {},
      ).expect(200)
    ).body,
  );
  await call('post', `/projects/${pid}/estimates/${version}/accept`, ho.token, {
    version,
    total_paise: sent.total_paise,
  }).expect(200);
  return sent;
}

const act = (pid: string, iid: string, action: string, token: string, body: object = {}) =>
  call('post', `/projects/${pid}/issues/${iid}/${action}`, token, body);

async function snag(pid: string) {
  return call('post', `/projects/${pid}/issues`, ho.token, {
    kind: 'snag',
    title: 'Shutter hinge loose',
    severity: 'major',
    owner: 'professional',
    due_date: await day(3),
    location_note: 'Kitchen, left wall',
    file_ids: [await photo(ho.userId)],
  });
}

interface Job {
  project: Project;
  milestoneId: string;
  issueId: string;
  summary: HandoverSummary;
}

/**
 * A job ready to close: version 1 accepted (two lines), its milestone confirmed, one snag raised,
 * fixed and accepted, handover requested and every line checked (the second as not done when asked).
 */
async function ready(opts: { notDone?: boolean; checkAll?: boolean } = {}): Promise<Job> {
  const project = Project.parse(
    (
      await call('post', `/conversations/${conv}/projects`, pro.token, {
        title: 'Kitchen and living room',
      }).expect(201)
    ).body,
  );
  await call('put', `/projects/${project.id}/estimates/draft`, pro.token, {
    lines: [
      { ...LINE, room: 'Kitchen', label: 'Base cabinets', quantity: 2, rate_paise: 50_000 },
      { ...LINE, room: 'Living room', label: 'TV unit', quantity: 1, rate_paise: 80_000 },
    ],
    payment_terms: 'Half before work starts, half at handover.',
    gst_mode: null,
    gst_rate_percent: null,
    milestones: [{ title: 'Shutters fitted', planned_date: await day(10) }],
  }).expect(200);
  await sendAndAccept(project.id, 1);
  const [m] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM project_milestones WHERE project_id = ${project.id}`;
  const mid = m!.id;
  await call('post', `/projects/${project.id}/milestones/${mid}/start`, pro.token, {}).expect(200);
  await call('post', `/projects/${project.id}/milestones/${mid}/submit`, pro.token, {}).expect(200);
  await call('post', `/projects/${project.id}/milestones/${mid}/confirm`, ho.token, {
    wording_version: MILESTONE_CONFIRM_WORDING_VERSION,
  }).expect(200);
  const s = IssueDetail.parse((await snag(project.id)).body);
  await act(project.id, s.id, 'start', pro.token).expect(200);
  await act(project.id, s.id, 'fix', pro.token, { file_ids: [await photo(pro.userId)] }).expect(
    200,
  );
  await act(project.id, s.id, 'accept', ho.token).expect(200);
  let summary = HandoverSummary.parse(
    (await call('post', `/projects/${project.id}/handover/request`, pro.token, {}).expect(200))
      .body,
  );
  const lines = summary.rooms.flatMap((r) => r.lines);
  if (opts.checkAll !== false) {
    for (const [i, l] of lines.entries()) {
      const result = opts.notDone && i === 1 ? 'not_done' : 'as_agreed';
      await call('put', `/projects/${project.id}/handover/lines/${l.line_key}`, pro.token, {
        result,
        ...(result === 'not_done' ? { note: 'Customer chose to keep the old unit' } : {}),
      }).expect(200);
    }
    summary = HandoverSummary.parse(
      (await call('get', `/projects/${project.id}/handover`, ho.token).expect(200)).body,
    );
  }
  return { project, milestoneId: mid, issueId: s.id, summary };
}

const closure = async (pid: string, token = ho.token) =>
  ProjectClosure.parse((await call('get', `/projects/${pid}/closure`, token).expect(200)).body);

const close = (pid: string, body: object, token = ho.token) =>
  call('post', `/projects/${pid}/close`, token, body);

async function statusOf(pid: string) {
  return Project.parse((await call('get', `/projects/${pid}`, ho.token).expect(200)).body).status;
}

async function cards(kind: string): Promise<ProjectEventCardPayload[]> {
  const msgs = MessageList.parse(
    (await request(server()).get(`${CONV}/${conv}/messages`).set(bearer(pro.token)).set(DRAWS))
      .body,
  );
  return msgs.data
    .map((mm) => mm.project_event)
    .filter((c): c is ProjectEventCardPayload => c?.kind === kind);
}

const handoverApprovals = (pid: string) =>
  h.db.sql<{ id: string; scope: string; subject_version: number; approver_user_id: string }[]>`
    SELECT id, scope, subject_version, approver_user_id FROM approvals
     WHERE subject_kind = 'handover' AND subject_id = ${pid}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9207');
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
  supportCookie = await staffSession(h, 'w403-support@tatva.test', 'support');
}, 60_000);

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  // One open job per conversation: clear any left open before the next test makes one.
  await h.db
    .sql`UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
          WHERE status IN ('proposed', 'active', 'handover')`;
});

describe('the closure list', () => {
  it('either side reads it; ready only in handover with every item done; strangers read NOT_FOUND', async () => {
    const { project } = await ready({ checkAll: false });
    const c = await closure(project.id);
    expect(c).toMatchObject({
      status: 'handover',
      ready: false,
      missing_count: 2,
      not_done_count: 0,
      accepted_estimate_version: 1,
      closed_at: null,
      approval: null,
      wording_version: HANDOVER_ACCEPT_WORDING_VERSION,
    });
    expect(c.items.map((i) => [i.kind, i.done])).toEqual([
      ['handover_requested', true],
      ['estimate_accepted', true],
      ['line_checked', false],
      ['line_checked', false],
      ['issue_accepted', true],
      ['milestone_confirmed', true],
    ]);
    expect(c.no_money_line).toBe(
      'Tatva records what you and Ankit Sharma agreed. Tatva does not collect, hold or release money.',
    );
    expect(c.wording).toContain(c.no_money_line);
    expect((await closure(project.id, pro.token)).missing_count).toBe(2);
    expect((await call('get', `/projects/${project.id}/closure`, strangerHo.token)).status).toBe(
      404,
    );
  });
});

describe('closing', () => {
  it('AC-01: every item done: closed with closed_at, one handover approval, a card, NTF-41 and the event', async () => {
    const { project } = await ready({ notDone: true });
    const before = await closure(project.id);
    expect(before).toMatchObject({ ready: true, not_done_count: 1 });
    expect(before.wording).toContain('I have seen the line marked not done.');
    const res = await close(project.id, { accepted_estimate_version: 1, ...WORDING });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = ProjectClosure.parse(res.body);
    expect(after).toMatchObject({ status: 'closed', ready: false, missing_count: 0 });
    expect(after.closed_at).toEqual(expect.any(String));
    expect(after.approval).toMatchObject({
      approver_name: 'Priya Kapoor',
      wording_version: HANDOVER_ACCEPT_WORDING_VERSION,
    });
    expect(await statusOf(project.id)).toBe('closed');
    const rows = await handoverApprovals(project.id);
    expect(rows).toEqual([
      {
        id: after.approval!.id,
        scope: 'execution',
        subject_version: 1,
        approver_user_id: ho.userId,
      },
    ]);
    const [a] = await h.db.sql<{ wording: string; content_hash: string }[]>`
      SELECT wording, content_hash FROM approvals WHERE id = ${after.approval!.id}`;
    expect(a!.wording).toContain('I have seen the line marked not done.');
    expect(a!.content_hash).toMatch(/^[0-9a-f]{64}$/);
    const [ev] = await h.db.sql<{ payload: { approval_id: string } }[]>`
      SELECT payload FROM project_events WHERE project_id = ${project.id} AND kind = 'project_closed'`;
    expect(ev!.payload.approval_id).toBe(after.approval!.id);
    expect((await cards('project_closed')).some((c) => c.project_id === project.id)).toBe(true);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-41'
         AND entity_id = ${project.id}`;
    expect(n!.n).toBe(1);
    const [e] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'project_closed' AND entity_id = ${project.id}`;
    expect(e!.props).toEqual({ project_id: project.id, approval_id: after.approval!.id });
    // A repeat answers the closure and writes nothing more.
    const again = await close(project.id, { accepted_estimate_version: 1, ...WORDING });
    expect(again.status).toBe(200);
    expect(await handoverApprovals(project.id)).toHaveLength(1);
  });

  it('AC-02: after close the professional starts a new job in the same conversation', async () => {
    const { project } = await ready();
    await close(project.id, { accepted_estimate_version: 1, ...WORDING }).expect(200);
    const next = await call('post', `/conversations/${conv}/projects`, pro.token, {
      title: 'Bedroom wardrobe',
    });
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    expect(Project.parse(next.body).status).toBe('proposed');
    expect(await statusOf(project.id)).toBe('closed');
  });

  it('AC-03 and AC-09: a reopened snag blocks the close with that snag listed; fixed and accepted, it closes once', async () => {
    const { project, issueId } = await ready();
    await act(project.id, issueId, 'reopen', ho.token, {
      reason: 'Hinge still loose after the fix',
    }).expect(409); // an accepted snag never changes (W4.01); add a new one instead
    const s2 = IssueDetail.parse((await snag(project.id)).body); // back to active (D-S2-4202)
    expect(await statusOf(project.id)).toBe('active');
    const blocked = await close(project.id, { accepted_estimate_version: 1, ...WORDING });
    expect(blocked.status).toBe(409);
    expect(err(blocked).code).toBe('PROJECT_STATE');
    expect(err(blocked).details).toMatchObject({ reason: 'close_blocked' });
    const items = (err(blocked).details as { items: { kind: string; id: string | null }[] }).items;
    expect(items).toEqual(
      expect.arrayContaining([
        { kind: 'handover_requested', id: null, status: 'active' },
        { kind: 'issue_accepted', id: s2.id, status: 'open' },
      ]),
    );
    expect(JSON.stringify(err(blocked).details)).not.toContain('Shutter hinge loose');
    expect(await handoverApprovals(project.id)).toHaveLength(0);
    // Recovery: fix and accept, ask for handover again, close.
    await act(project.id, s2.id, 'start', pro.token).expect(200);
    await act(project.id, s2.id, 'fix', pro.token, { file_ids: [await photo(pro.userId)] }).expect(
      200,
    );
    await act(project.id, s2.id, 'accept', ho.token).expect(200);
    await call('post', `/projects/${project.id}/handover/request`, pro.token, {}).expect(200);
    await close(project.id, { accepted_estimate_version: 1, ...WORDING }).expect(200);
    expect(await statusOf(project.id)).toBe('closed');
    expect(await handoverApprovals(project.id)).toHaveLength(1);
  });

  it('an unchecked line blocks the close in handover and the job stays in handover', async () => {
    const { project, summary } = await ready({ checkAll: false });
    const blocked = await close(project.id, { accepted_estimate_version: 1, ...WORDING });
    expect(blocked.status).toBe(409);
    const items = (err(blocked).details as { items: { kind: string; id: string }[] }).items;
    expect(items.map((i) => i.kind)).toEqual(['line_checked', 'line_checked']);
    expect(items.map((i) => i.id).sort()).toEqual(
      summary.rooms.flatMap((r) => r.lines.map((l) => l.line_key)).sort(),
    );
    expect(await statusOf(project.id)).toBe('handover');
  });

  it('AC-04: the professional cannot close; the stranger reads NOT_FOUND; nothing changes', async () => {
    const { project } = await ready();
    const byPro = await close(project.id, { accepted_estimate_version: 1, ...WORDING }, pro.token);
    expect([403, 404]).toContain(byPro.status);
    expect(['ROLE_REQUIRED', 'NOT_FOUND']).toContain(err(byPro).code);
    const byStranger = await close(
      project.id,
      { accepted_estimate_version: 1, ...WORDING },
      strangerHo.token,
    );
    expect(byStranger.status).toBe(404);
    expect(await statusOf(project.id)).toBe('handover');
    expect(await handoverApprovals(project.id)).toHaveLength(0);
  });

  it('AC-05: an older accepted version is ESTIMATE_STALE; an old wording is VALIDATION_FAILED; a bad body 400', async () => {
    const { project } = await ready();
    const stale = await close(project.id, { accepted_estimate_version: 2, ...WORDING });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('ESTIMATE_STALE');
    const wording = await close(project.id, {
      accepted_estimate_version: 1,
      wording_version: 'handover-accept-v0',
    });
    expect(wording.status).toBe(400);
    expect((await close(project.id, { ...WORDING })).status).toBe(400);
    expect(await statusOf(project.id)).toBe('handover');
  });

  it('a pack hash that is not the latest ready pack is ESTIMATE_STALE; the latest one closes and is pinned', async () => {
    const { project } = await ready();
    const first = ProjectExport.parse(
      (await call('post', `/projects/${project.id}/exports`, ho.token, {}).expect(202)).body,
    );
    const hash = 'b'.repeat(64);
    const [file] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, upload_completed_at)
      VALUES (${ho.userId}, 'project_export', ${`exports/projects/${first.id}.pdf`}, 'application/pdf',
              4000, 'clean', now()) RETURNING id`;
    await h.db
      .sql`UPDATE project_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                 content_hash = ${hash} WHERE id = ${first.id}`;
    expect((await closure(project.id)).latest_pack_hash).toBe(hash);
    const wrong = await close(project.id, {
      accepted_estimate_version: 1,
      pack_content_hash: 'c'.repeat(64),
      ...WORDING,
    });
    expect(wrong.status).toBe(409);
    expect(err(wrong)).toMatchObject({
      code: 'ESTIMATE_STALE',
      details: { reason: 'pack_changed' },
    });
    const ok = ProjectClosure.parse(
      (
        await close(project.id, {
          accepted_estimate_version: 1,
          pack_content_hash: hash,
          ...WORDING,
        }).expect(200)
      ).body,
    );
    const [a] = await h.db.sql<{ pins: Record<string, unknown> }[]>`
      SELECT pins FROM approvals WHERE id = ${ok.approval!.id}`;
    expect(a!.pins).toEqual({ pack_content_hash: hash });
    // AC-07: the pack still exports and downloads after close.
    const read = ProjectExport.parse(
      (await call('get', `/projects/${project.id}/exports/${first.id}`, pro.token).expect(200))
        .body,
    );
    expect(read).toMatchObject({ status: 'ready', content_hash: hash });
    expect(read.url).toEqual(expect.any(String));
    const again = await call('post', `/projects/${project.id}/exports`, pro.token, {});
    expect(again.status).toBe(202);
  });

  it('proposed and cancelled jobs are a plain state error', async () => {
    const project = Project.parse(
      (
        await call('post', `/conversations/${conv}/projects`, pro.token, { title: 'Study' }).expect(
          201,
        )
      ).body,
    );
    const res = await close(project.id, { accepted_estimate_version: 1, ...WORDING });
    expect(res.status).toBe(409);
    expect(err(res)).toMatchObject({ code: 'PROJECT_STATE', details: { reason: 'proposed' } });
  });
});

describe('a closed job is read only', () => {
  it('AC-06: every write route answers 409 PROJECT_STATE; reads keep working', async () => {
    const { project, milestoneId, issueId, summary } = await ready();
    await close(project.id, { accepted_estimate_version: 1, ...WORDING }).expect(200);
    const pid = project.id;
    const lineKey = summary.rooms[0]!.lines[0]!.line_key;
    const homeownerFile = await photo(ho.userId);
    const proFile = await photo(pro.userId);
    const writes: [string, 'post' | 'put' | 'patch', string, string, object][] = [
      ['rename', 'patch', `/projects/${pid}`, pro.token, { title: 'Renamed' }],
      ['cancel', 'post', `/projects/${pid}/cancel`, ho.token, { reason: 'Changed my mind' }],
      ['nudge', 'post', `/projects/${pid}/nudge`, pro.token, {}],
      [
        'draft',
        'put',
        `/projects/${pid}/estimates/draft`,
        pro.token,
        {
          lines: [{ ...LINE, room: null, label: 'Extra', quantity: 1, rate_paise: 1_000 }],
          payment_terms: 'On completion.',
          gst_mode: null,
          gst_rate_percent: null,
        },
      ],
      [
        'send',
        'post',
        `/projects/${pid}/estimates/draft/send`,
        pro.token,
        { change_reason: 'One more item' },
      ],
      [
        'decline',
        'post',
        `/projects/${pid}/estimates/1/decline`,
        ho.token,
        { version: 1, total_paise: 180_000 },
      ],
      [
        'start milestone',
        'post',
        `/projects/${pid}/milestones/${milestoneId}/start`,
        pro.token,
        {},
      ],
      [
        'submit milestone',
        'post',
        `/projects/${pid}/milestones/${milestoneId}/submit`,
        pro.token,
        {},
      ],
      [
        'move milestone',
        'post',
        `/projects/${pid}/milestones/${milestoneId}/move`,
        pro.token,
        { to_date: await day(20), reason: 'Material delayed by supplier' },
      ],
      [
        'evidence',
        'post',
        `/projects/${pid}/evidence`,
        pro.token,
        { file_id: proFile, line_key: lineKey },
      ],
      [
        'raise snag (homeowner)',
        'post',
        `/projects/${pid}/issues`,
        ho.token,
        {
          kind: 'snag',
          title: 'Paint chipped',
          severity: 'minor',
          owner: 'professional',
          due_date: await day(3),
          file_ids: [homeownerFile],
        },
      ],
      ['edit snag', 'patch', `/projects/${pid}/issues/${issueId}`, ho.token, { title: 'Hinge' }],
      ['start snag', 'post', `/projects/${pid}/issues/${issueId}/start`, pro.token, {}],
      ['fix snag', 'post', `/projects/${pid}/issues/${issueId}/fix`, pro.token, {}],
      [
        'reopen snag',
        'post',
        `/projects/${pid}/issues/${issueId}/reopen`,
        ho.token,
        { reason: 'Hinge still loose' },
      ],
      ['request handover', 'post', `/projects/${pid}/handover/request`, pro.token, {}],
      ['withdraw handover', 'post', `/projects/${pid}/handover/withdraw`, pro.token, {}],
      [
        'check line',
        'put',
        `/projects/${pid}/handover/lines/${lineKey}`,
        pro.token,
        { result: 'changed', note: 'Changed after close' },
      ],
    ];
    for (const [name, method, path, token, body] of writes) {
      const res = await call(method, path, token, body);
      const code = res.status >= 400 ? err(res).code : null;
      expect({ name, status: res.status, code }).toEqual({
        name,
        status: 409,
        code: 'PROJECT_STATE',
      });
    }
    // A repeat of an accept or confirm that is already done reads the record back and writes nothing
    // (the W4.01 and W4.04 retry rule, D-S2-4304); the row is unchanged.
    const [beforeRepeat] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_events WHERE project_id = ${pid}`;
    await call('post', `/projects/${pid}/issues/${issueId}/accept`, ho.token, {}).expect(200);
    await call('post', `/projects/${pid}/milestones/${milestoneId}/confirm`, ho.token, {
      wording_version: MILESTONE_CONFIRM_WORDING_VERSION,
    }).expect(200);
    const [afterRepeat] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_events WHERE project_id = ${pid}`;
    expect(afterRepeat!.n).toBe(beforeRepeat!.n);
    expect(await statusOf(pid)).toBe('closed');
    const [counts] = await h.db.sql<{ issues: number; evidence: number; moves: number }[]>`
      SELECT (SELECT count(*)::int FROM project_issues WHERE project_id = ${pid}) AS issues,
             (SELECT count(*)::int FROM project_evidence WHERE project_id = ${pid}) AS evidence,
             (SELECT count(*)::int FROM project_milestone_date_changes WHERE milestone_id = ${milestoneId})
               AS moves`;
    expect(counts).toEqual({ issues: 1, evidence: 2, moves: 0 });
    // Reads keep working for both sides.
    await call('get', `/projects/${pid}`, pro.token).expect(200);
    await call('get', `/projects/${pid}/handover`, ho.token).expect(200);
    await call('get', `/projects/${pid}/issues`, pro.token).expect(200);
  });

  it('the approvals row cannot be changed or deleted by the API role', async () => {
    const { project } = await ready();
    const c = ProjectClosure.parse(
      (await close(project.id, { accepted_estimate_version: 1, ...WORDING }).expect(200)).body,
    );
    const id = c.approval!.id;
    await expect(
      h.db.sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE tatva_app`;
        await tx`UPDATE approvals SET wording = 'changed' WHERE id = ${id}`;
      }),
    ).rejects.toThrow();
    await expect(
      h.db.sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE tatva_app`;
        await tx`DELETE FROM approvals WHERE id = ${id}`;
      }),
    ).rejects.toThrow();
    expect(await handoverApprovals(project.id)).toHaveLength(1);
  });

  it('staff see the closed badge data and the closure list, read only', async () => {
    const { project } = await ready({ notDone: true });
    await close(project.id, { accepted_estimate_version: 1, ...WORDING }).expect(200);
    const rec = AdminProjectRecord.parse(
      (
        await request(server())
          .get(`${API}/admin/projects/${project.id}`)
          .set('Origin', ADMIN_ORIGIN)
          .set('Cookie', supportCookie)
          .set('X-Access-Reason', encodeURIComponent('Closure support'))
          .expect(200)
      ).body,
    );
    expect(rec.status).toBe('closed');
    expect(rec.closed_at).toEqual(expect.any(String));
    expect(rec.closure).toMatchObject({ ready: false, missing_count: 0, not_done_count: 1 });
    expect(rec.closure!.approved_at).toEqual(expect.any(String));
    expect(rec.events.at(-1)?.kind).toBe('project_closed');
  });
});
