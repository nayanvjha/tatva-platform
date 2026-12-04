import { randomUUID } from 'node:crypto';
import {
  AdminProjectRecord,
  Estimate,
  HEADER,
  HandoverLine,
  HandoverSummary,
  IssueDetail,
  MessageList,
  Project,
  ProjectExport,
  type ProjectEventCardPayload,
} from '@tatva/contracts';
import { PROJECT_EXPORT_JOB } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EXPORT_JOBS } from '../src/infra/infra.module';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Scenario 2 W4.02 structured handover (PR-3). The professional asks for handover once every snag is
 * accepted (D-PR-13); each accepted estimate line becomes a handover line the professional checks;
 * outstanding items and changed-in-version are worked out on read; the homeowner adding a snag sends
 * the job back to active; a job in handover is still the conversation's open job; either side asks for
 * the handover pack. AC-06 and AC-07 (the render and its retries) are in
 * apps/worker/test/handover-pdf.test.ts; erasure in apps/worker/test/deletion-diff.test.ts.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let pro: Member & { proId: string };
let strangerHo: Member;
let conv: string;
let supportCookie: string;
let jobs: Queue;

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

async function photo(owner: string) {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       upload_completed_at)
    VALUES (${owner}, 'project_evidence', ${`project-evidence/${randomUUID()}.jpg`}, 'image/jpeg',
            2000, 'clean', now())
    RETURNING id`;
  return f!.id;
}

const LINE = {
  kind: 'item',
  unit: 'nos',
  spec: null,
  source: null,
} as const;

async function sendAndAccept(pid: string, version: number, accept = true): Promise<Estimate> {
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
  await call(
    'post',
    `/projects/${pid}/estimates/${version}/${accept ? 'accept' : 'decline'}`,
    ho.token,
    {
      version,
      total_paise: sent.total_paise,
    },
  ).expect(200);
  return sent;
}

/** An active job: two lines in two rooms (and one with none), one milestone, version 1 accepted. */
async function active(): Promise<{ project: Project; v1: Estimate }> {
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
      { ...LINE, room: null, label: 'Site cleaning', quantity: 1, rate_paise: 5_000 },
    ],
    payment_terms: 'Half before work starts, half at handover.',
    gst_mode: null,
    gst_rate_percent: null,
    milestones: [{ title: 'Shutters fitted', planned_date: await day(10) }],
  }).expect(200);
  const v1 = await sendAndAccept(project.id, 1);
  return { project, v1 };
}

async function snag(pid: string, token = ho.token, owner = ho.userId) {
  return call('post', `/projects/${pid}/issues`, token, {
    kind: 'snag',
    title: 'Shutter hinge loose',
    severity: 'major',
    owner: 'professional',
    due_date: await day(3),
    location_note: 'Kitchen, left wall',
    file_ids: [await photo(owner)],
  });
}

const act = (pid: string, iid: string, action: string, token: string, body: object = {}) =>
  call('post', `/projects/${pid}/issues/${iid}/${action}`, token, body);

/** A snag raised by the homeowner, fixed by the professional and accepted. */
async function acceptedSnag(pid: string): Promise<string> {
  const s = IssueDetail.parse((await snag(pid)).body);
  await act(pid, s.id, 'start', pro.token).expect(200);
  await act(pid, s.id, 'fix', pro.token, { file_ids: [await photo(pro.userId)] }).expect(200);
  await act(pid, s.id, 'accept', ho.token).expect(200);
  return s.id;
}

const requestHandover = (pid: string, body: object = {}, token = pro.token) =>
  call('post', `/projects/${pid}/handover/request`, token, body);

async function inHandover(): Promise<{ project: Project; summary: HandoverSummary }> {
  const { project } = await active();
  const res = await requestHandover(project.id, { handover_note: 'Oil the hinges once a year.' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { project, summary: HandoverSummary.parse(res.body) };
}

async function statusOf(pid: string) {
  return Project.parse((await call('get', `/projects/${pid}`, ho.token).expect(200)).body).status;
}

async function cards(kind: string): Promise<ProjectEventCardPayload[]> {
  const msgs = MessageList.parse(
    (await request(server()).get(`${CONV}/${conv}/messages`).set(bearer(ho.token)).set(DRAWS)).body,
  );
  return msgs.data
    .map((m) => m.project_event)
    .filter((c): c is ProjectEventCardPayload => c?.kind === kind);
}

const lineKeys = (s: HandoverSummary) => s.rooms.flatMap((r) => r.lines.map((l) => l.line_key));

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9206');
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
  supportCookie = await staffSession(h, 'w402-support@tatva.test', 'support');
  jobs = h.app.get<Queue>(EXPORT_JOBS);
}, 60_000);

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  // A job in handover is open too (D-S2-4201), so clear it before the next test makes one.
  await h.db
    .sql`UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
          WHERE status IN ('proposed', 'active', 'handover')`;
});

describe('requesting handover', () => {
  it('AC-01: one snag not accepted blocks the request, lists that snag, and the job stays active', async () => {
    const { project } = await active();
    const s = IssueDetail.parse((await snag(project.id)).body);
    const res = await requestHandover(project.id);
    expect(res.status).toBe(409);
    const e = err(res);
    expect(e.code).toBe('PROJECT_STATE');
    expect(e.details).toMatchObject({ reason: 'not_ready' });
    expect((e.details as { blocking: unknown[] }).blocking).toEqual([
      { reason: 'open_issue', ref_id: s.id, title: null, status: 'open' },
    ]);
    expect(await statusOf(project.id)).toBe('active');
    expect(
      await h.db.sql`SELECT 1 FROM project_handover_lines WHERE project_id = ${project.id}`,
    ).toHaveLength(0);
  });

  it('a sent change nobody can answer during handover blocks the request too', async () => {
    const { project, v1 } = await active();
    await call('put', `/projects/${project.id}/estimates/draft`, pro.token, {
      lines: v1.lines.map(({ line_no: _n, amount_paise: _a, ...l }) => l),
      payment_terms: 'Half before work starts, half at handover.',
      gst_mode: null,
      gst_rate_percent: null,
    }).expect(200);
    await call('post', `/projects/${project.id}/estimates/draft/send`, pro.token, {
      change_reason: 'Added a coat of polish',
    }).expect(200);
    const res = await requestHandover(project.id);
    expect(res.status).toBe(409);
    expect((err(res).details as { blocking: { reason: string }[] }).blocking).toEqual([
      expect.objectContaining({ reason: 'change_waiting' }),
    ]);
  });

  it('AC-02: all snags accepted: handover, one line per accepted line, a card and NTF-99 for the homeowner', async () => {
    const { project, v1 } = await active();
    await acceptedSnag(project.id);
    const res = await requestHandover(project.id, { handover_note: 'Oil the hinges once a year.' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const s = HandoverSummary.parse(res.body);
    expect(s).toMatchObject({
      status: 'handover',
      handover_note: 'Oil the hinges once a year.',
      accepted_estimate_version: 1,
      line_count: 3,
      checked_count: 0,
      ready: false,
      professional_name: expect.any(String),
    });
    expect(s.rooms.map((r) => [r.room, r.lines.map((l) => l.label)])).toEqual([
      ['Kitchen', ['Base cabinets']],
      ['Living room', ['TV unit']],
      [null, ['Site cleaning']],
    ]);
    expect(lineKeys(s).sort()).toEqual(v1.lines.map((l) => l.line_key).sort());
    expect(s.no_money_line).toBe(
      `Tatva records what you and ${s.professional_name} agreed. Tatva does not collect, hold or release money.`,
    );
    expect(await statusOf(project.id)).toBe('handover');
    const c = await cards('handover_requested');
    expect(c.some((x) => x.project_id === project.id)).toBe(true);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE user_id = ${ho.userId} AND event_code = 'NTF-99'
         AND deep_link = ${`/record/${project.id}/handover`}`;
    expect(n!.n).toBe(1);
    // Asking again while in handover is a state error.
    expect((await requestHandover(project.id)).status).toBe(409);
  });

  it('only the professional asks; a phone number in the note is BLOCKED_TEXT', async () => {
    const { project } = await active();
    expect([403, 404]).toContain((await requestHandover(project.id, {}, ho.token)).status);
    const res = await requestHandover(project.id, { handover_note: 'Call me on 98765 43210' });
    expect(res.status).toBe(422);
    expect(err(res).code).toBe('BLOCKED_TEXT');
    expect(await statusOf(project.id)).toBe('active');
  });

  it('AC-05: while a job waits for handover, a second job in the conversation is refused', async () => {
    await inHandover();
    const res = await call('post', `/conversations/${conv}/projects`, pro.token, {
      title: 'Bedroom',
    });
    expect(res.status).toBe(409);
    expect(err(res)).toMatchObject({ code: 'PROJECT_STATE', details: { reason: 'open_project' } });
  });

  it('estimate writes and milestone moves stay refused during handover', async () => {
    const { project } = await inHandover();
    const put = await call('put', `/projects/${project.id}/estimates/draft`, pro.token, {
      lines: [],
      payment_terms: 'x',
      gst_mode: null,
      gst_rate_percent: null,
    });
    expect(put.status).toBe(409);
    expect(err(put).details).toMatchObject({ reason: 'handover' });
    const cancel = await call('post', `/projects/${project.id}/cancel`, pro.token, {
      reason: 'Client moved house',
    });
    expect(cancel.status).toBe(409);
  });
});

describe('back to active', () => {
  it('AC-04: the homeowner adds a snag in handover: the job returns to active with handover_returned', async () => {
    const { project } = await inHandover();
    const res = await snag(project.id);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const s = IssueDetail.parse(res.body);
    expect(await statusOf(project.id)).toBe('active');
    const [ev] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_events
       WHERE project_id = ${project.id} AND kind = 'handover_returned'
         AND payload->>'issue_id' = ${s.id}`;
    expect(ev!.n).toBe(1);
    const c = await cards('handover_returned');
    expect(c.some((x) => x.project_id === project.id && x.issue_id === s.id)).toBe(true);
    // The lines and their results stay for the next request.
    expect(
      await h.db.sql`SELECT 1 FROM project_handover_lines WHERE project_id = ${project.id}`,
    ).toHaveLength(3);
  });

  it('the professional cannot raise a snag during handover', async () => {
    const { project } = await inHandover();
    const res = await snag(project.id, pro.token, pro.userId);
    expect(res.status).toBe(409);
    expect(await statusOf(project.id)).toBe('handover');
  });

  it('the professional withdraws: back to active with a card; a second withdraw is a state error', async () => {
    const { project } = await inHandover();
    const res = await call('post', `/projects/${project.id}/handover/withdraw`, pro.token, {});
    expect(res.status).toBe(200);
    expect(HandoverSummary.parse(res.body).status).toBe('active');
    expect((await cards('handover_withdrawn')).some((x) => x.project_id === project.id)).toBe(true);
    expect(
      (await call('post', `/projects/${project.id}/handover/withdraw`, pro.token, {})).status,
    ).toBe(409);
  });

  it('a re-request keeps the results of lines still agreed', async () => {
    const { project, summary } = await inHandover();
    const key = lineKeys(summary)[0]!;
    await call('put', `/projects/${project.id}/handover/lines/${key}`, pro.token, {
      result: 'as_agreed',
    }).expect(200);
    await call('post', `/projects/${project.id}/handover/withdraw`, pro.token, {}).expect(200);
    const again = HandoverSummary.parse((await requestHandover(project.id).expect(200)).body);
    const line = again.rooms.flatMap((r) => r.lines).find((l) => l.line_key === key)!;
    expect(line.result).toBe('as_agreed');
    expect(again.checked_count).toBe(1);
  });
});

describe('checking lines and the summary', () => {
  it('the professional marks lines; the homeowner and a closed job are refused (AC-09)', async () => {
    const { project, summary } = await inHandover();
    const [a, b, c] = lineKeys(summary) as [string, string, string];
    const ok = await call('put', `/projects/${project.id}/handover/lines/${a}`, pro.token, {
      result: 'as_agreed',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(HandoverLine.parse(ok.body)).toMatchObject({ result: 'as_agreed', note: null });
    expect(
      [403, 404].includes(
        (
          await call('put', `/projects/${project.id}/handover/lines/${b}`, ho.token, {
            result: 'as_agreed',
          })
        ).status,
      ),
    ).toBe(true);
    const blocked = await call('put', `/projects/${project.id}/handover/lines/${b}`, pro.token, {
      result: 'not_done',
      note: 'Call 98765 43210 for the handle',
    });
    expect(blocked.status).toBe(422);
    expect(
      (
        await call('put', `/projects/${project.id}/handover/lines/${b}`, pro.token, {
          result: 'not_done',
          note: 'a'.repeat(281),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('put', `/projects/${project.id}/handover/lines/${randomUUID()}`, pro.token, {
          result: 'as_agreed',
        })
      ).status,
    ).toBe(404);
    await call('put', `/projects/${project.id}/handover/lines/${b}`, pro.token, {
      result: 'not_done',
      note: 'Handle to come next week',
    }).expect(200);
    const [hist] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_events
       WHERE project_id = ${project.id} AND kind = 'handover_line_checked'`;
    expect(hist!.n).toBe(2);

    const s = HandoverSummary.parse(
      (await call('get', `/projects/${project.id}/handover`, ho.token).expect(200)).body,
    );
    expect(s.outstanding.map((o) => [o.kind, o.ref_id])).toEqual([
      ['line_not_done', b],
      ['line_unchecked', c],
      ['milestone_open', s.milestones[0]!.id],
    ]);
    expect(s.outstanding_count).toBe(3);
    expect(s.ready).toBe(false);
    expect(s.approvals).toEqual([
      expect.objectContaining({
        subject: 'estimate',
        version: 1,
        decision: 'approved',
        approver_role: 'homeowner',
        approver_name: 'Priya Kapoor',
      }),
    ]);
    expect(s.milestones[0]).toMatchObject({ title: 'Shutters fitted', moves: 0 });

    // AC-09: once closed, the API answers 409 and the database refuses a direct write.
    await h.db
      .sql`UPDATE projects SET status = 'closed', closed_at = now() WHERE id = ${project.id}`;
    const closed = await call('put', `/projects/${project.id}/handover/lines/${c}`, pro.token, {
      result: 'as_agreed',
    });
    expect(closed.status).toBe(409);
    await expect(
      h.db.sql`UPDATE project_handover_lines SET result = 'as_agreed', checked_at = now()
                WHERE project_id = ${project.id} AND line_key = ${c}`,
    ).rejects.toThrow(/the job is closed/);
    // Closed jobs still read.
    expect(
      HandoverSummary.parse(
        (await call('get', `/projects/${project.id}/handover`, ho.token).expect(200)).body,
      ).status,
    ).toBe('closed');
  });

  it('AC-03: a line changed in accepted version 3 reads changed_in_version 3 (a declined version 2 does not count)', async () => {
    const { project, v1 } = await active();
    const [cab, tv, clean] = v1.lines as [
      Estimate['lines'][number],
      Estimate['lines'][number],
      Estimate['lines'][number],
    ];
    const draft = async (lines: object[]) =>
      call('put', `/projects/${project.id}/estimates/draft`, pro.token, {
        lines,
        payment_terms: 'Half before work starts, half at handover.',
        gst_mode: null,
        gst_rate_percent: null,
      }).expect(200);
    const strip = ({ line_no: _n, amount_paise: _a, ...l }: Estimate['lines'][number]) => l;
    // v2 changes the TV unit, and is declined.
    await draft([strip(cab), { ...strip(tv), quantity: 2 }, strip(clean)]);
    await sendAndAccept(project.id, 2, false);
    // v3 changes the cabinets, and is accepted.
    await draft([{ ...strip(cab), quantity: 3 }, strip(tv), strip(clean)]);
    await sendAndAccept(project.id, 3);
    const s = HandoverSummary.parse((await requestHandover(project.id).expect(200)).body);
    const byKey = new Map(s.rooms.flatMap((r) => r.lines).map((l) => [l.line_key, l]));
    expect(byKey.get(cab.line_key)).toMatchObject({
      changed_in_version: 3,
      estimate_version: 3,
      quantity: 3,
    });
    expect(byKey.get(tv.line_key)!.changed_in_version).toBeNull();
    expect(byKey.get(clean.line_key)!.changed_in_version).toBeNull();
  });

  it('AC-08: a stranger reads NOT_FOUND; active reads "not requested"; staff see the handover', async () => {
    const { project } = await active();
    const notYet = HandoverSummary.parse(
      (await call('get', `/projects/${project.id}/handover`, ho.token).expect(200)).body,
    );
    expect(notYet).toMatchObject({ status: 'active', requested_at: null, line_count: 0 });
    expect((await call('get', `/projects/${project.id}/handover`, strangerHo.token)).status).toBe(
      404,
    );
    await requestHandover(project.id).expect(200);
    const rec = AdminProjectRecord.parse(
      (
        await request(server())
          .get(`${API}/admin/projects/${project.id}`)
          .set('Origin', ADMIN_ORIGIN)
          .set('Cookie', supportCookie)
          .set('X-Access-Reason', encodeURIComponent('Handover support'))
          .expect(200)
      ).body,
    );
    expect(rec.handover).toMatchObject({ outstanding_count: 4, latest_export_status: null });
    expect(rec.handover!.lines).toHaveLength(3);
  });
});

describe('the handover pack', () => {
  it('is refused before handover, queued once in handover, and the repeat returns the same export', async () => {
    const { project } = await active();
    const early = await call('post', `/projects/${project.id}/exports`, ho.token, {});
    expect(early.status).toBe(409);
    await requestHandover(project.id).expect(200);
    const first = ProjectExport.parse(
      (await call('post', `/projects/${project.id}/exports`, ho.token, {}).expect(202)).body,
    );
    expect(first).toMatchObject({ status: 'queued', url: null, file_id: null, mine: true });
    expect(first.file_name).toBe('Kitchen and living room, handover pack.pdf');
    const job = await jobs.getJob(`pe-${first.id}`);
    expect(job?.name).toBe(PROJECT_EXPORT_JOB);
    expect(job?.data).toEqual({ export_id: first.id });
    expect(job?.opts.attempts).toBe(3);
    const again = ProjectExport.parse(
      (await call('post', `/projects/${project.id}/exports`, pro.token, {}).expect(202)).body,
    );
    expect(again).toMatchObject({ id: first.id, mine: false });
    const read = ProjectExport.parse(
      (await call('get', `/projects/${project.id}/exports/${first.id}`, pro.token).expect(200))
        .body,
    );
    expect(read.status).toBe('queued');
    expect(
      (await call('get', `/projects/${project.id}/exports/${first.id}`, strangerHo.token)).status,
    ).toBe(404);
    expect(
      (await call('post', `/projects/${project.id}/exports`, strangerHo.token, {})).status,
    ).toBe(404);
    const summary = HandoverSummary.parse(
      (await call('get', `/projects/${project.id}/handover`, ho.token).expect(200)).body,
    );
    expect(summary.latest_export?.id).toBe(first.id);
  });

  it('a ready pack gives the two people a signed link and its hash; the daily limit is RATE_LIMITED', async () => {
    const { project } = await inHandover();
    const first = ProjectExport.parse(
      (await call('post', `/projects/${project.id}/exports`, ho.token, {}).expect(202)).body,
    );
    const [file] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status)
      VALUES (${ho.userId}, 'project_export', ${`exports/projects/${first.id}.pdf`}, 'application/pdf',
              2000, 'clean', true, 'approved')
      RETURNING id`;
    const hash = 'b'.repeat(64);
    await h.db
      .sql`UPDATE project_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                     content_hash = ${hash}, page_count = 2, byte_size = 2000 WHERE id = ${first.id}`;
    const ready = ProjectExport.parse(
      (await call('get', `/projects/${project.id}/exports/${first.id}`, pro.token).expect(200))
        .body,
    );
    expect(ready).toMatchObject({ status: 'ready', file_id: file!.id, content_hash: hash });
    expect(ready.url).toEqual(expect.any(String));
    // The pack file is not anyone else's to fetch through the owner file route.
    expect((await call('get', `/files/${file!.id}/link?variant=original`, pro.token)).status).toBe(
      404,
    );
    await h.db
      .sql`UPDATE settings SET value = value || '{"project_export_per_day":1}'::jsonb WHERE key = 'limits.rate'`;
    try {
      const limited = await call('post', `/projects/${project.id}/exports`, pro.token, {});
      expect(limited.status).toBe(429);
      expect(err(limited).code).toBe('RATE_LIMITED');
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value - 'project_export_per_day' WHERE key = 'limits.rate'`;
    }
  });
});
