import { createHash, randomUUID } from 'node:crypto';
import {
  ApprovalList,
  Approval,
  ErrorEnvelope,
  Estimate,
  HEADER,
  HomeProjectDetail,
  PlanDetail,
  Project,
  SpineProjectList,
} from '@tatva/contracts';
import {
  APPROVAL_DECISIONS,
  APPROVAL_SCOPES,
  APPROVAL_SUBJECT_KINDS,
  APPROVER_ROLES,
  canonicalJson,
  DESIGN_APPROVAL_WORDING_VERSION,
  estimateSnapshot,
} from '@tatva/core';
import {
  ApprovalDecision,
  ApprovalScope,
  ApprovalSubjectKind,
  ApproverRole,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Scenario 2 W0.04, the unified approval record, on the real AppModule. Accepting an estimate on a
 * job linked to a home project writes one approvals row (estimate, the version, scope commercial,
 * a 64-hex hash of the canonical snapshot, role homeowner) and one audit row (AC-01); a newer
 * version's acceptance supersedes it; a decline is a rejected row; the design cannot change after
 * acceptance (AC-05). The project's history lists every decision for members only (AC-07). The
 * generic route approves a plan version: a second live approval by the same role is 409
 * APPROVAL_CONFLICT, also when two arrive at once (AC-06); an old version is 409 APPROVAL_STALE; a
 * viewer cannot approve.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let viewer: Member;
let stranger: Member;
let pro: Member & { proId: string };
let projectId: string;
let conv: string;
let planId: string;

const server = () => h.app.getHttpServer();
const API = '/api/v1';
const DRAWS = { [HEADER.messageKinds]: 'brief,document,project_event' };
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`${API}${p}`).set(bearer(t)).set(DRAWS),
  post: (p: string, b: object = {}) =>
    request(server()).post(`${API}${p}`).set(bearer(t)).set(DRAWS).send(b),
  put: (p: string, b: object) =>
    request(server()).put(`${API}${p}`).set(bearer(t)).set(DRAWS).send(b),
});
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const hash = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');
const scene = (name = 'Our flat') =>
  applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
const line = (rate = 50_000) => ({
  room: 'Kitchen',
  kind: 'item',
  label: 'Base cabinets',
  quantity: 2,
  unit: 'running_ft',
  rate_paise: rate,
  spec: null,
  source: null,
});
const draft = (rate = 50_000) => ({
  lines: [line(rate)],
  payment_terms: 'Half before work starts, half at handover.',
  gst_mode: null,
  gst_rate_percent: null,
});
const history = async (token = ho.token) =>
  ApprovalList.parse(
    (await as(token).get(`/home-projects/${projectId}/approvals`).expect(200)).body,
  ).data;

async function join(who: Member, role: string) {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${who.userId}`;
  await as(ho.token)
    .post(`/home-projects/${projectId}/members`, { phone: u!.phone.slice(-10), role })
    .expect(201);
  const mine = SpineProjectList.parse((await as(who.token).get('/me/projects').expect(200)).body);
  await as(who.token)
    .post(`/me/project-invites/${mine.data.find((p) => p.id === projectId)!.invite_id}/accept`)
    .expect(200);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9872');
  ho = await k.homeowner('Priya Kapoor', 'homeowner');
  viewer = await k.homeowner('Kabir Das', 'homeowner');
  stranger = await k.homeowner('Neha Jain', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  await h.valkey.flushdb();
  for (const f of ['features.plan_studio', 'features.project_spine', 'features.project_record'])
    await setting(f, { enabled: true });
  await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  await h.db.sql`
    UPDATE settings SET value = value || '{"project_create_per_day":1000,"estimate_send_per_hour":100}'::jsonb
     WHERE key = 'limits.rate'`;
  projectId = HomeProjectDetail.parse(
    (await as(ho.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(pro, 'professional');
  await join(viewer, 'viewer');
  planId = PlanDetail.parse(
    (await as(ho.token).post('/plans', { scene: scene(), project_id: projectId }).expect(201)).body,
  ).id;
  const id = (await k.enquire(ho.token, pro.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${id}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
    .expect(201);
  conv = id;
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
});

describe('the contracts and core lists agree', () => {
  it('names the same kinds, scopes, decisions and roles', () => {
    expect(ApprovalSubjectKind.options).toEqual([...APPROVAL_SUBJECT_KINDS]);
    expect(ApprovalScope.options).toEqual([...APPROVAL_SCOPES]);
    expect(ApprovalDecision.options).toEqual([...APPROVAL_DECISIONS]);
    expect(ApproverRole.options).toEqual([...APPROVER_ROLES]);
  });
});

describe('estimate decisions (AC-01, AC-05)', () => {
  let job: Project;
  let v1: Estimate;

  it('AC-01: accepting writes one approvals row with the hash of the snapshot and one audit row', async () => {
    job = Project.parse(
      (
        await as(pro.token)
          .post(`/conversations/${conv}/projects`, { title: 'Kitchen', home_project_id: projectId })
          .expect(201)
      ).body,
    );
    await as(pro.token).put(`/projects/${job.id}/estimates/draft`, draft()).expect(200);
    v1 = Estimate.parse(
      (await as(pro.token).post(`/projects/${job.id}/estimates/draft/send`, {}).expect(200)).body,
    );
    const audits = async () =>
      (
        await h.db.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM audit_log WHERE action = 'approval.record'`
      )[0]!.n;
    const before = await audits();
    await as(ho.token)
      .post(`/projects/${job.id}/estimates/1/accept`, { version: 1, total_paise: v1.total_paise })
      .expect(200);
    const rows = (await history()).filter((a) => a.subject_id === job.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subject_kind: 'estimate',
      subject_version: 1,
      scope: 'commercial',
      decision: 'approved',
      approver_role: 'homeowner',
      approver_name: 'Priya Kapoor',
      home_project_id: projectId,
      supersedes_id: null,
      backfilled: false,
    });
    expect(rows[0]!.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.content_hash).toBe(
      hash(
        estimateSnapshot({
          job_id: job.id,
          version: 1,
          total_paise: v1.total_paise,
          design_project_id: null,
          design_version: null,
          board_id: null,
        }),
      ),
    );
    expect(await audits()).toBe(before + 1);
  });

  it('AC-05: after acceptance a different design is 409 PROJECT_STATE accepted and the job is unchanged', async () => {
    const [d] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type, current_version)
      VALUES (${ho.userId}, 'Kitchen plan', 'kitchen', 1) RETURNING id`;
    await h.db.sql`
      INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
      VALUES (${d!.id}, 1, '{}'::jsonb, '{}'::jsonb, 0, 0, 'concept_only', ${ho.userId})`;
    const r = await as(ho.token)
      .put(`/projects/${job.id}/design`, { design_project_id: d!.id })
      .expect(409);
    expect(ErrorEnvelope.parse(r.body).error).toMatchObject({
      code: 'PROJECT_STATE',
      details: { reason: 'accepted' },
    });
    const after = Project.parse((await as(ho.token).get(`/projects/${job.id}`).expect(200)).body);
    expect(after.design).toBeNull();
  });

  it('a newer version accepted supersedes the standing approval, also after a decline', async () => {
    await as(pro.token).put(`/projects/${job.id}/estimates/draft`, draft(60_000)).expect(200);
    const v2 = Estimate.parse(
      (
        await as(pro.token)
          .post(`/projects/${job.id}/estimates/draft/send`, { change_reason: 'More cabinets' })
          .expect(200)
      ).body,
    );
    await as(ho.token)
      .post(`/projects/${job.id}/estimates/2/accept`, { version: 2, total_paise: v2.total_paise })
      .expect(200);
    await as(pro.token).put(`/projects/${job.id}/estimates/draft`, draft(70_000)).expect(200);
    const v3 = Estimate.parse(
      (
        await as(pro.token)
          .post(`/projects/${job.id}/estimates/draft/send`, { change_reason: 'Even more' })
          .expect(200)
      ).body,
    );
    await as(ho.token)
      .post(`/projects/${job.id}/estimates/3/decline`, { version: 3, total_paise: v3.total_paise })
      .expect(200);
    // A later acceptance still supersedes version 2, which stood through the decline.
    await as(pro.token).put(`/projects/${job.id}/estimates/draft`, draft(80_000)).expect(200);
    const v4 = Estimate.parse(
      (
        await as(pro.token)
          .post(`/projects/${job.id}/estimates/draft/send`, { change_reason: 'Final' })
          .expect(200)
      ).body,
    );
    await as(ho.token)
      .post(`/projects/${job.id}/estimates/4/accept`, { version: 4, total_paise: v4.total_paise })
      .expect(200);
    const rows = (await history())
      .filter((a) => a.subject_id === job.id)
      .reverse()
      .map((a) => [a.decision, a.subject_version]);
    expect(rows).toEqual([
      ['approved', 1],
      ['superseded', 1],
      ['approved', 2],
      ['rejected', 3],
      ['superseded', 2],
      ['approved', 4],
    ]);
  });
});

describe('the history and the generic design approval (AC-06, AC-07)', () => {
  it('AC-07: a stranger gets 404 on the history and on the generic route', async () => {
    const r = await as(stranger.token).get(`/home-projects/${projectId}/approvals`).expect(404);
    expect(codeOf(r.body)).toBe('PROJECT_NOT_FOUND');
    await as(stranger.token)
      .post(`/home-projects/${projectId}/approvals`, {
        subject_kind: 'plan_version',
        subject_id: planId,
        version: 1,
        scope: 'design',
        decision: 'approved',
        wording_version: DESIGN_APPROVAL_WORDING_VERSION,
      })
      .expect(404);
    // Members read it.
    for (const who of [pro, viewer]) await history(who.token);
  });

  it('a viewer cannot approve; the owner can; the same approval again is 409 APPROVAL_CONFLICT', async () => {
    const body = {
      subject_kind: 'plan_version',
      subject_id: planId,
      version: 1,
      scope: 'design',
      decision: 'approved',
      wording_version: DESIGN_APPROVAL_WORDING_VERSION,
    };
    await as(viewer.token).post(`/home-projects/${projectId}/approvals`, body).expect(404);
    const a = Approval.parse(
      (await as(ho.token).post(`/home-projects/${projectId}/approvals`, body).expect(201)).body,
    );
    expect(a).toMatchObject({ subject_kind: 'plan_version', approver_role: 'homeowner' });
    const again = await as(ho.token)
      .post(`/home-projects/${projectId}/approvals`, body)
      .expect(409);
    expect(codeOf(again.body)).toBe('APPROVAL_CONFLICT');
    // An unknown wording version is refused.
    await as(ho.token)
      .post(`/home-projects/${projectId}/approvals`, { ...body, wording_version: 'made-up' })
      .expect(400);
  });

  it('AC-06: two approvals at once by the professional: one succeeds, the other is 409 APPROVAL_CONFLICT', async () => {
    const body = {
      subject_kind: 'plan_version',
      subject_id: planId,
      version: 1,
      scope: 'design',
      decision: 'approved',
      wording_version: DESIGN_APPROVAL_WORDING_VERSION,
    };
    const [a, b] = await Promise.all([
      as(pro.token).post(`/home-projects/${projectId}/approvals`, body),
      as(pro.token).post(`/home-projects/${projectId}/approvals`, body),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(codeOf((a.status === 409 ? a : b).body)).toBe('APPROVAL_CONFLICT');
    const live = (await history()).filter(
      (x) => x.subject_id === planId && x.approver_role === 'professional',
    );
    expect(live.map((x) => x.decision)).toEqual(['approved']);
  });

  it('a version that is not the current one is 409 APPROVAL_STALE', async () => {
    const plan = PlanDetail.parse((await as(ho.token).get(`/plans/${planId}`).expect(200)).body);
    await as(ho.token)
      .put(`/plans/${planId}`, { base_version: plan.current_version, scene: scene('Next') })
      .expect(200);
    const r = await as(ho.token)
      .post(`/home-projects/${projectId}/approvals`, {
        subject_kind: 'plan_version',
        subject_id: planId,
        version: 1,
        scope: 'design',
        decision: 'rejected',
        wording_version: DESIGN_APPROVAL_WORDING_VERSION,
      })
      .expect(409);
    expect(codeOf(r.body)).toBe('APPROVAL_STALE');
  });

  it('lists newest first with the approver and role', async () => {
    const rows = await history();
    const times = rows.map((r) => r.decided_at);
    expect([...times].sort().reverse()).toEqual(times);
    expect(rows.some((r) => r.approver_role === 'professional' && r.approver_name)).toBe(true);
  });
});
