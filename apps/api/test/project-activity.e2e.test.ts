import { randomUUID } from 'node:crypto';
import {
  Estimate,
  MilestoneList,
  Project,
  ProjectActivityPage,
  type ProjectActivityItem,
} from '@tatva/contracts';
import { MILESTONE_CONFIRM_WORDING_VERSION } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * P0.2 activity: `GET /projects/{id}/activity` reads the job's existing `project_events` log, newest
 * first, with a signed cursor. Real rows come from the estimate-accept and milestone-confirm writes
 * (same transaction as the change). Authorised as `GET /projects/{id}`: a stranger, an unknown id and
 * the switch off all read NOT_FOUND. The professional's draft-estimate work is hidden from the
 * homeowner; no free text is returned.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let pro: Member & { proId: string };
let strangerHo: Member;
let strangerPro: Member & { proId: string };
let conv: string;

const server = () => h.app.getHttpServer();
const err = (res: { body: unknown }) => errorOf(res.body);
const API = '/api/v1';

const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

const call = (method: 'get' | 'post' | 'put', path: string, token: string, body?: object) => {
  const r = request(server())[method](`${API}${path}`).set(bearer(token));
  return body === undefined ? r : r.send(body);
};

const activity = (pid: string, token: string, q = '') =>
  call('get', `/projects/${pid}/activity${q}`, token);

async function day(n: number): Promise<string> {
  const [r] = await h.db.sql<{ d: string }[]>`
    SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date + ${n}::int, 'YYYY-MM-DD') AS d`;
  return r!.d;
}

async function photo(owner: string) {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       upload_completed_at)
    VALUES (${owner}, 'project_evidence'::file_purpose, ${`project-evidence/${randomUUID()}.jpg`},
            'image/jpeg', 2000, 'clean', now())
    RETURNING id`;
  return f!.id;
}

/** A job with v1 sent and accepted, and its one milestone submitted and confirmed. */
async function confirmedJob(): Promise<{ project: Project; milestoneId: string }> {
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
  const mid = MilestoneList.parse(
    (await call('get', `/projects/${project.id}/milestones`, ho.token).expect(200)).body,
  ).data[0]!.id;
  const ms = (a: string) => `/projects/${project.id}/milestones/${mid}/${a}`;
  await call('post', ms('start'), pro.token, {}).expect(200);
  await call('post', `/projects/${project.id}/evidence`, pro.token, {
    file_id: await photo(pro.userId),
    milestone_id: mid,
    caption: 'Carcass level checked',
  }).expect(201);
  await call('post', ms('submit'), pro.token, { note: 'All carcasses fixed' }).expect(200);
  await call('post', ms('confirm'), ho.token, {
    wording_version: MILESTONE_CONFIRM_WORDING_VERSION,
  }).expect(200);
  return { project, milestoneId: mid };
}

async function all(pid: string, token: string, limit: number): Promise<ProjectActivityItem[]> {
  const out: ProjectActivityItem[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const q: string = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await activity(pid, token, q);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = ProjectActivityPage.parse(res.body);
    expect(page.data.length).toBeLessThanOrEqual(limit);
    out.push(...page.data);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '9211');
  ho = await k.homeowner('Priya Kapoor', 'homeowner');
  strangerHo = await k.homeowner('Sanjana Iyer', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  strangerPro = await k.verifiedPro('Arjun Nair');
  await setting('features.project_record', { enabled: true });
  await h.db
    .sql`UPDATE settings SET value = value || '{"project_create_per_day":100}'::jsonb WHERE key = 'limits.rate'`;
  conv = (await k.enquire(ho.token, pro.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${conv}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
    .expect(201);
}, 60_000);

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await setting('features.project_record', { enabled: true });
  await h.db
    .sql`UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
          WHERE status IN ('proposed', 'active')`;
});

describe('reading the activity', () => {
  it('real rows from estimate accept and milestone confirm, newest first, for both sides', async () => {
    const { project, milestoneId } = await confirmedJob();
    for (const [token, me] of [
      [ho.token, 'homeowner'],
      [pro.token, 'professional'],
    ] as const) {
      const page = ProjectActivityPage.parse((await activity(project.id, token).expect(200)).body);
      const kinds = page.data.map((e) => e.kind);
      expect(kinds.slice(0, 2)).toEqual(['milestone_confirmed', 'milestone_submitted']);
      expect(kinds).toContain('estimate_accepted');
      expect(kinds).toContain('project_proposed');
      expect(kinds.at(-1)).toBe('project_updated');
      const confirmed = page.data[0]!;
      expect(confirmed).toMatchObject({
        group: 'milestone',
        milestone: { id: milestoneId, title: 'Shutters fitted' },
        actor: { side: 'homeowner', display_name: 'Priya Kapoor', is_me: me === 'homeowner' },
      });
      const accepted = page.data.find((e) => e.kind === 'estimate_accepted')!;
      expect(accepted).toMatchObject({ group: 'estimate', version: 1 });
      // No free text: the submit note and evidence caption never appear.
      expect(JSON.stringify(page.data)).not.toMatch(/All carcasses|Carcass level/);
      const times = page.data.map((e) => e.created_at);
      expect([...times].sort().reverse()).toEqual(times);
    }
  });

  it('hides the professional draft-estimate work from the homeowner', async () => {
    const { project } = await confirmedJob();
    await h.db.sql`
      INSERT INTO project_events (project_id, kind, actor_user_id, payload)
      VALUES (${project.id}, 'project_updated', ${pro.userId},
              ${JSON.stringify({ change: 'estimate_filled_from_plan', plan_id: randomUUID(), lines: 3 })}::jsonb)`;
    const asHo = ProjectActivityPage.parse((await activity(project.id, ho.token).expect(200)).body);
    expect(asHo.data.some((e) => e.fields.includes('estimate_filled_from_plan'))).toBe(false);
    const asPro = ProjectActivityPage.parse(
      (await activity(project.id, pro.token).expect(200)).body,
    );
    expect(asPro.data[0]).toMatchObject({
      kind: 'project_updated',
      fields: ['estimate_filled_from_plan'],
    });
  });
});

describe('pagination', () => {
  it('walks every row once, newest first, across rows that share one instant', async () => {
    const { project } = await confirmedJob();
    // Five rows written in one statement share created_at, as rows of one transaction do.
    await h.db.sql`
      INSERT INTO project_events (project_id, kind, actor_user_id, payload)
      SELECT ${project.id}, 'project_updated', ${pro.userId}, '{"fields":["title"]}'::jsonb
        FROM generate_series(1, 5)`;
    const [count] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_events WHERE project_id = ${project.id}`;
    const n = count!.n;
    for (const limit of [1, 2, 3]) {
      const rows = await all(project.id, pro.token, limit);
      expect(rows).toHaveLength(n);
      expect(new Set(rows.map((r) => r.id)).size).toBe(n);
      const times = rows.map((r) => r.created_at);
      expect([...times].sort().reverse()).toEqual(times);
    }
  });

  it('a cursor is bound to its job and side: elsewhere it is 400 INVALID_CURSOR', async () => {
    const a = (await confirmedJob()).project;
    const first = ProjectActivityPage.parse(
      (await activity(a.id, pro.token, '?limit=1').expect(200)).body,
    );
    const cursor = encodeURIComponent(first.next_cursor!);
    expect(err(await activity(a.id, ho.token, `?cursor=${cursor}`).expect(400)).code).toBe(
      'INVALID_CURSOR',
    );
    const b = (await confirmedJob()).project;
    expect(err(await activity(b.id, pro.token, `?cursor=${cursor}`).expect(400)).code).toBe(
      'INVALID_CURSOR',
    );
    expect(err(await activity(a.id, pro.token, '?cursor=forged.tag').expect(400)).code).toBe(
      'INVALID_CURSOR',
    );
    expect(err(await activity(a.id, pro.token, '?limit=51').expect(400)).code).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('authorisation matches GET /projects/{id}', () => {
  it('strangers, unknown ids and a bad id read NOT_FOUND, as the project read does', async () => {
    const { project } = await confirmedJob();
    for (const token of [strangerHo.token, strangerPro.token]) {
      const read = await call('get', `/projects/${project.id}`, token);
      const act = await activity(project.id, token);
      expect(act.status).toBe(read.status);
      expect(act.status).toBe(404);
      expect(err(act).code).toBe('NOT_FOUND');
    }
    expect(err(await activity(randomUUID(), ho.token).expect(404)).code).toBe('NOT_FOUND');
    expect(err(await activity('not-a-uuid', ho.token).expect(404)).code).toBe('NOT_FOUND');
  });

  it('NOT_FOUND to everyone while features.project_record is off', async () => {
    const { project } = await confirmedJob();
    await setting('features.project_record', { enabled: false });
    for (const token of [ho.token, pro.token]) {
      expect(err(await activity(project.id, token).expect(404)).code).toBe('NOT_FOUND');
    }
  });
});
