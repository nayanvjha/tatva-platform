import { randomUUID } from 'node:crypto';
import {
  AdminProjectList,
  AdminProjectRecord,
  computeTotals,
  Estimate,
  HEADER,
  Project,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';

/**
 * ADM-PR-01, the staff read-only project view (PR1.4; D-PR1-24, D-PR1-52 to D-PR1-58). Staff of every role
 * read a project's header, every version that left the professional and its history; each read writes one
 * `project.view` (or `project.list`) audit row with the access reason. No session and a member's app
 * session are refused (401), an unknown or malformed id is NOT_FOUND, and the switch does not hide it.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let pro: Member & { proId: string };
let conv: string;
let project: Project;
let v1: Estimate;
let v2: Estimate;
const cookies = {} as Record<StaffRole, string>;
const staffIds = {} as Record<StaffRole, string>;

const server = () => h.app.getHttpServer();
const API = '/api/v1';
const DRAWS = { [HEADER.messageKinds]: 'brief,document,project_event' };
const MADE_UP = '00000000-0000-4000-8000-0000000000ab';

const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switchOn = (on: boolean) => setting('features.project_record', { enabled: on });

const member = (method: 'get' | 'post' | 'put', path: string, token: string, body?: object) => {
  const r = request(server())[method](`${API}${path}`).set(bearer(token)).set(DRAWS);
  return body === undefined ? r : r.send(body);
};

const staffGet = (
  role: StaffRole | null,
  path: string,
  reason: string | null = 'Support ticket 2207',
) => {
  let r = request(server()).get(`${API}/admin${path}`).set('Origin', ADMIN_ORIGIN);
  if (role) r = r.set('Cookie', cookies[role]);
  if (reason !== null) r = r.set('X-Access-Reason', encodeURIComponent(reason));
  return r;
};

const audits = (action: string, entityId: string) =>
  h.db.sql<{ actor_type: string; actor_id: string; reason: string; entity_type: string }[]>`
    SELECT actor_type, actor_id, reason, entity_type FROM audit_log
     WHERE action = ${action} AND entity_id = ${entityId} ORDER BY id`;

const line = (over: object = {}) => ({
  room: 'Kitchen',
  kind: 'item',
  label: 'Base cabinets',
  quantity: 2,
  unit: 'running_ft',
  rate_paise: 50_000,
  spec: null,
  source: null,
  ...over,
});

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 3 });
  for (const role of ['super_admin', 'ops', 'support'] as const) {
    cookies[role] = await staffSession(h, `pr-admin-${role}@tatva.test`, role);
    const [s] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = ${`pr-admin-${role}@tatva.test`}`;
    staffIds[role] = s!.id;
  }
  k = conversationKit(h, '9867');
  ho = await k.homeowner('Priya Kapoor', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  conv = (await k.enquire(ho.token, pro.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${conv}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
    .expect(201);

  await switchOn(true);
  await h.valkey.flushdb();
  project = Project.parse(
    (
      await member('post', `/conversations/${conv}/projects`, pro.token, {
        title: 'Kitchen and living room',
      }).expect(201)
    ).body,
  );
  const draft = (lines: object[], gst: object = { gst_mode: null, gst_rate_percent: null }) => ({
    lines,
    payment_terms: 'Half before work starts, half at handover.',
    ...gst,
  });
  await member('put', `/projects/${project.id}/estimates/draft`, pro.token, draft([line()])).expect(
    200,
  );
  v1 = Estimate.parse(
    (
      await member('post', `/projects/${project.id}/estimates/draft/send`, pro.token, {}).expect(
        200,
      )
    ).body,
  );
  await member('post', `/projects/${project.id}/estimates/1/accept`, ho.token, {
    version: 1,
    total_paise: v1.total_paise,
  }).expect(200);
  await member(
    'put',
    `/projects/${project.id}/estimates/draft`,
    pro.token,
    draft([line(), line({ room: 'Living room', label: 'TV unit', quantity: 1, unit: 'nos' })], {
      gst_mode: 'exclusive',
      gst_rate_percent: 18,
    }),
  ).expect(200);
  v2 = Estimate.parse(
    (
      await member('post', `/projects/${project.id}/estimates/draft/send`, pro.token, {
        change_reason: 'Added the TV unit you asked for.',
      }).expect(200)
    ).body,
  );
  // A fresh draft (version 3) that has not left the professional.
  await member('put', `/projects/${project.id}/estimates/draft`, pro.token, draft([line()])).expect(
    200,
  );
});

afterAll(async () => {
  await h?.close();
});

describe('GET /admin/projects/{id} (ADM-PR-01)', () => {
  it('lets the support role read the whole record and writes one audit row per view', async () => {
    const before = (await audits('project.view', project.id)).length;
    const res = await staffGet('support', `/projects/${project.id}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const r = AdminProjectRecord.parse(res.body);

    expect(r).toMatchObject({
      id: project.id,
      conversation_id: conv,
      title: 'Kitchen and living room',
      status: 'active',
      homeowner: { user_id: ho.userId, display_name: 'Priya Kapoor', is_former_member: false },
      professional: { user_id: pro.userId, professional_id: pro.proId, is_former_member: false },
      accepted_estimate_version: 1,
      has_draft: true,
      frozen: false,
    });
    expect(r.professional.name_snapshot).not.toBeNull();

    // Every sent version, oldest first, with lines, totals, GST, terms and the change reason; no draft.
    expect(r.estimates.map((e) => [e.version, e.status])).toEqual([
      [1, 'accepted'],
      [2, 'sent'],
    ]);
    const first = r.estimates[0]!;
    expect(first.lines).toEqual(v1.lines);
    expect([first.subtotal_paise, first.gst_paise, first.total_paise]).toEqual([
      v1.subtotal_paise,
      v1.gst_paise,
      v1.total_paise,
    ]);
    expect(first.decided_at).not.toBeNull();
    const second = r.estimates[1]!;
    expect(second.change_reason).toBe('Added the TV unit you asked for.');
    expect(second.payment_terms).toBe('Half before work starts, half at handover.');
    expect(second.lines.map((l) => l.label)).toEqual(['Base cabinets', 'TV unit']);
    expect(second.gst_mode).toBe('exclusive');
    const totals = computeTotals(second.lines, { gst_mode: 'exclusive', gst_rate_percent: 18 });
    expect({
      subtotal_paise: second.subtotal_paise,
      gst_paise: second.gst_paise,
      total_paise: second.total_paise,
    }).toEqual(totals);
    expect(second.total_paise).toBe(v2.total_paise);

    // History oldest first, with the actor named by side; no free text in it.
    expect(r.events.map((e) => e.kind)).toEqual([
      'project_updated',
      'project_proposed',
      'estimate_accepted',
      'change_sent',
    ]);
    expect(r.events[0]).toMatchObject({ fields: ['created'], actor: { side: 'professional' } });
    expect(r.events[1]).toMatchObject({ version: 1, actor: { user_id: pro.userId } });
    expect(r.events[2]).toMatchObject({
      version: 1,
      actor: { user_id: ho.userId, side: 'homeowner', display_name: 'Priya Kapoor' },
    });
    expect(JSON.stringify(r.events)).not.toContain('TV unit you asked');

    const rows = await audits('project.view', project.id);
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toEqual({
      actor_type: 'staff',
      actor_id: staffIds.support,
      reason: 'Support ticket 2207',
      entity_type: 'project',
    });

    await staffGet('support', `/projects/${project.id}`, 'Second look').expect(200);
    const again = await audits('project.view', project.id);
    expect(again).toHaveLength(before + 2);
    expect(again.at(-1)!.reason).toBe('Second look');
  });

  it('lets ops and super admin read it too, each audited under their own id', async () => {
    for (const role of ['ops', 'super_admin'] as const) {
      await staffGet(role, `/projects/${project.id}`).expect(200);
      const rows = await audits('project.view', project.id);
      expect(rows.at(-1)!.actor_id).toBe(staffIds[role]);
    }
  });

  it('refuses no session and a member session with 401, and writes no audit row', async () => {
    const before = (await audits('project.view', project.id)).length;
    const none = await staffGet(null, `/projects/${project.id}`);
    expect([none.status, errorOf(none.body).code]).toEqual([401, 'UNAUTHENTICATED']);
    for (const token of [ho.token, pro.token]) {
      const res = await staffGet(null, `/projects/${project.id}`).set(bearer(token));
      expect([res.status, errorOf(res.body).code]).toEqual([401, 'UNAUTHENTICATED']);
    }
    expect(await audits('project.view', project.id)).toHaveLength(before);
  });

  it('needs the access reason before anything is read', async () => {
    const before = (await audits('project.view', project.id)).length;
    const res = await staffGet('support', `/projects/${project.id}`, null);
    expect(res.status).toBe(400);
    expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
    expect(await audits('project.view', project.id)).toHaveLength(before);
  });

  it('answers 404 for an unknown or malformed id, with no audit row', async () => {
    const unknown = await staffGet('support', `/projects/${MADE_UP}`);
    expect([unknown.status, errorOf(unknown.body).code]).toEqual([404, 'NOT_FOUND']);
    const bad = await staffGet('support', '/projects/not-a-uuid');
    expect([bad.status, errorOf(bad.body).code]).toEqual([404, 'NOT_FOUND']);
    expect(await audits('project.view', MADE_UP)).toHaveLength(0);
  });

  it('still reads while the switch is off', async () => {
    await switchOn(false);
    try {
      const r = AdminProjectRecord.parse(
        (await staffGet('support', `/projects/${project.id}`).expect(200)).body,
      );
      expect(r.estimates).toHaveLength(2);
    } finally {
      await switchOn(true);
    }
  });
});

describe('GET /admin/projects?conversation_id= (reach from a conversation)', () => {
  it('lists the projects of a conversation and audits the read with the reason', async () => {
    const res = await staffGet('ops', `/projects?conversation_id=${conv}`).expect(200);
    const list = AdminProjectList.parse(res.body);
    expect(list.data).toEqual([
      expect.objectContaining({
        id: project.id,
        title: 'Kitchen and living room',
        status: 'active',
      }),
    ]);
    const rows = await audits('project.list', conv);
    expect(rows.at(-1)).toEqual({
      actor_type: 'staff',
      actor_id: staffIds.ops,
      reason: 'Support ticket 2207',
      entity_type: 'conversation',
    });
  });

  it('answers an empty list for a conversation with no projects, and refuses a bad query', async () => {
    const empty = AdminProjectList.parse(
      (await staffGet('support', `/projects?conversation_id=${MADE_UP}`).expect(200)).body,
    );
    expect(empty.data).toEqual([]);
    const missing = await staffGet('support', '/projects');
    expect(missing.status).toBe(400);
    const none = await staffGet(null, `/projects?conversation_id=${conv}`).set(bearer(ho.token));
    expect(none.status).toBe(401);
  });
});

describe('no admin write exists for projects (D-PR1-52)', () => {
  it('has no route that changes a project', async () => {
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const agent = request(server());
      const res = await agent[method](`${API}/admin/projects/${project.id}`)
        .set('Origin', ADMIN_ORIGIN)
        .set('Cookie', cookies.super_admin)
        .send({});
      // Nest answers 404 for an unknown path and 405 for a known path with no such method.
      expect([404, 405], method).toContain(res.status);
    }
  });
});
