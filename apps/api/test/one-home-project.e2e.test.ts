import { randomUUID } from 'node:crypto';
import {
  AdminJobHomeLinkList,
  CanvasDocument,
  ErrorEnvelope,
  HEADER,
  HomeProjectDetail,
  HomeProjectJobList,
  HomeProjectPeople,
  HomeProjectSteps,
  PlanDetail,
  ProjectMemberList,
  SpineIntegrity,
  SpineProjectList,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, emptyRequirements } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Scenario 2 W0.03, one home project for every job, plan and canvas, on the real AppModule. One
 * project membership opens the plan, the canvas, the brief and the jobs by role: a professional
 * member opens plans and canvases with no `plan_members` row (AC-01), adds steps (AC-02), and cannot
 * manage members, archive or delete; a viewer cannot save a plan or edit a canvas (AC-03) and loses
 * access the moment they are removed (AC-10); every member reads the brief while its edit stays the
 * owner's (AC-07). A job names its homeowner's project or gets 409 PROJECT_MISMATCH (AC-04); a pinned
 * plan link without a version is 400 (AC-08). The console lists the jobs waiting for a project and
 * staff link one, audited with the reason. Strangers get 404 on every new route.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let ho2: Member;
let viewer: Member;
let stranger: Member;
let pro: Member & { proId: string };
let projectId: string;
let otherProjectId: string;
let planId: string;
let canvasId: string;
let conv: string;
let staffCookie: string;

const server = () => h.app.getHttpServer();
const API = '/api/v1';
const DRAWS = { [HEADER.messageKinds]: 'brief,document,project_event' };
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`${API}${p}`).set(bearer(t)).set(DRAWS),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`${API}${p}`).set(bearer(t)).set(DRAWS);
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
  put: (p: string, b: object) => request(server()).put(`${API}${p}`).set(bearer(t)).send(b),
  patch: (p: string, b: object) => request(server()).patch(`${API}${p}`).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(`${API}${p}`).set(bearer(t)),
});
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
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

async function phoneOf(userId: string): Promise<string> {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${userId}`;
  return u!.phone.slice(-10);
}

async function join(who: Member, role: string) {
  await as(ho.token)
    .post(`/home-projects/${projectId}/members`, { phone: await phoneOf(who.userId), role })
    .expect(201);
  const mine = SpineProjectList.parse((await as(who.token).get('/me/projects').expect(200)).body);
  const row = mine.data.find((p) => p.id === projectId)!;
  expect(row.role).toBe(role);
  await as(who.token).post(`/me/project-invites/${row.invite_id}/accept`).expect(200);
}

async function activeConversation(homeowner: Member, professional: Member & { proId: string }) {
  const id = (await k.enquire(homeowner.token, professional.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${id}/messages`)
    .set(bearer(professional.token))
    .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
    .expect(201);
  return id;
}

const createJob = (body: object) => as(pro.token).post(`/conversations/${conv}/projects`, body);
const jobsOf = async (c: string) =>
  (
    await h.db.sql<{ id: string; home_project_id: string | null }[]>`
      SELECT id, home_project_id FROM projects WHERE conversation_id = ${c}`
  ).map((r) => ({ ...r }));
const closeOpen = () =>
  h.db
    .sql`UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
            WHERE status IN ('proposed', 'active')`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  k = conversationKit(h, '9873');
  ho = await k.homeowner('Asha Rao', 'homeowner');
  ho2 = await k.homeowner('Rahul Verma', 'homeowner');
  viewer = await k.homeowner('Kabir Das', 'homeowner');
  stranger = await k.homeowner('Neha Jain', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  await h.valkey.flushdb();
  for (const f of [
    'features.plan_studio',
    'features.project_spine',
    'features.canvas_web',
    'features.project_record',
    'features.boards',
  ])
    await setting(f, { enabled: true });
  await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  await h.db.sql`
    UPDATE settings SET value = value || '{"project_create_per_day":1000}'::jsonb WHERE key = 'limits.rate'`;
  projectId = HomeProjectDetail.parse(
    (await as(ho.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  otherProjectId = HomeProjectDetail.parse(
    (await as(ho2.token).post('/home-projects', { name: 'Their flat' }).expect(201)).body,
  ).id;
  await as(ho.token)
    .patch(`/home-projects/${projectId}`, { requirements: emptyRequirements() })
    .expect(200);
  planId = PlanDetail.parse(
    (await as(ho.token).post('/plans', { scene: scene(), project_id: projectId }).expect(201)).body,
  ).id;
  canvasId = CanvasDocument.parse(
    (
      await as(ho.token)
        .post('/canvas/documents', { title: 'Mood', home_project_id: projectId }, randomUUID())
        .expect(201)
    ).body,
  ).id;
  await join(pro, 'professional');
  await join(viewer, 'viewer');
  conv = await activeConversation(ho, pro);
  staffCookie = await staffSession(h, 'w003-ops@tatva.test', 'ops');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
});

describe('one membership opens plan, canvas, brief and steps (AC-01, AC-02, AC-07)', () => {
  it('AC-01: the professional opens and saves the plan and opens the canvas with no plan_members row', async () => {
    const [pm] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM plan_members WHERE user_id = ${pro.userId}`;
    expect(pm!.n).toBe(0);
    const plan = PlanDetail.parse((await as(pro.token).get(`/plans/${planId}`).expect(200)).body);
    await as(pro.token)
      .put(`/plans/${planId}`, { base_version: plan.current_version, scene: scene('Saved by pro') })
      .expect(200);
    const doc = (await as(pro.token).get(`/canvas/documents/${canvasId}`).expect(200)).body as {
      document: { role: string };
    };
    expect(doc.document.role).toBe('editor');
    const [v] = await h.db.sql<{ version: number }[]>`
      SELECT version FROM canvas_documents WHERE id = ${canvasId}`;
    await as(pro.token)
      .post(`/canvas/documents/${canvasId}/ops`, {
        base_version: v!.version,
        ops: [
          {
            op: 'create',
            element: {
              id: randomUUID(),
              type: 'shape',
              parent_id: null,
              z: 1,
              x: 0,
              y: 0,
              w: 10,
              h: 10,
              rotation: 0,
              props: { shape: 'rectangle', fill: 'sage' },
              locked: false,
            },
          },
        ],
      })
      .expect(200);
  });

  it('AC-07: every member reads the brief and requirements; the brief edit stays the owner’s', async () => {
    for (const who of [pro, viewer]) {
      const d = HomeProjectDetail.parse(
        (await as(who.token).get(`/home-projects/${projectId}`).expect(200)).body,
      );
      expect(d.id).toBe(projectId);
      expect('brief' in d).toBe(true);
      expect(d.requirements).toEqual(
        HomeProjectDetail.parse((await as(ho.token).get(`/home-projects/${projectId}`)).body)
          .requirements,
      );
      expect(d.requirements).not.toBeNull();
      expect(d.plans.map((p) => p.id)).toContain(planId);
      const r = await as(who.token)
        .patch(`/home-projects/${projectId}`, { name: 'Renamed' })
        .expect(404);
      expect(codeOf(r.body)).toBe('NOT_FOUND');
    }
    await as(stranger.token).get(`/home-projects/${projectId}`).expect(404);
  });

  it('AC-02: the professional adds and ticks a step; a viewer and a stranger get 404', async () => {
    const steps = HomeProjectSteps.parse(
      (
        await as(pro.token)
          .post(`/home-projects/${projectId}/steps`, { title: 'Measure the kitchen' })
          .expect(201)
      ).body,
    );
    const step = steps.items.find((s) => s.title === 'Measure the kitchen')!;
    await as(pro.token)
      .patch(`/home-projects/${projectId}/steps/${step.id}`, { done: true })
      .expect(200);
    for (const who of [viewer, stranger])
      await as(who.token)
        .post(`/home-projects/${projectId}/steps`, { title: 'Not mine' })
        .expect(404);
    // Removing a step stays the owner's.
    await as(pro.token).del(`/home-projects/${projectId}/steps/${step.id}`).expect(404);
  });

  it('the professional cannot add members, rename, archive or delete the project', async () => {
    await as(pro.token)
      .post(`/home-projects/${projectId}/members`, { phone: '9873999999', role: 'viewer' })
      .expect(404);
    await as(pro.token).post(`/home-projects/${projectId}/archive`).expect(404);
    await as(pro.token).del(`/home-projects/${projectId}`).expect(404);
  });

  it('People and Members show the same people, with the professional role', async () => {
    const people = HomeProjectPeople.parse(
      (await as(pro.token).get(`/home-projects/${projectId}/people`).expect(200)).body,
    );
    const members = ProjectMemberList.parse(
      (await as(ho.token).get(`/home-projects/${projectId}/members`).expect(200)).body,
    );
    expect(people.people[0]).toMatchObject({ role: 'owner', is_me: false });
    const fromPeople = people.people
      .slice(1)
      .map((p) => `${p.first_name}:${p.role}`)
      .sort();
    const fromMembers = members.data
      .filter((m) => m.status === 'active' || m.status === 'invited')
      .map((m) => `${m.first_name}:${m.role}`)
      .sort();
    expect(fromPeople).toEqual(fromMembers);
    expect(fromPeople).toContain('Ankit:professional');
    expect(people.people.find((p) => p.is_me)?.role).toBe('professional');
    await as(stranger.token).get(`/home-projects/${projectId}/people`).expect(404);
  });
});

describe('a viewer cannot edit (AC-03) and a pinned link needs its version (AC-08)', () => {
  it('AC-03: a viewer saving the plan or editing the canvas gets 404 and nothing changes', async () => {
    const before = PlanDetail.parse((await as(ho.token).get(`/plans/${planId}`).expect(200)).body);
    await as(viewer.token)
      .put(`/plans/${planId}`, { base_version: before.current_version, scene: scene('Viewer') })
      .expect(404);
    const after = PlanDetail.parse((await as(ho.token).get(`/plans/${planId}`).expect(200)).body);
    expect(after.current_version).toBe(before.current_version);
    const [v] = await h.db.sql<{ version: number }[]>`
      SELECT version FROM canvas_documents WHERE id = ${canvasId}`;
    await as(viewer.token)
      .post(`/canvas/documents/${canvasId}/ops`, {
        base_version: v!.version,
        ops: [
          {
            op: 'create',
            element: {
              id: randomUUID(),
              type: 'shape',
              parent_id: null,
              z: 1,
              x: 0,
              y: 0,
              w: 10,
              h: 10,
              rotation: 0,
              props: { shape: 'rectangle', fill: 'sage' },
              locked: false,
            },
          },
        ],
      })
      .expect(404);
    const [v2] = await h.db.sql<{ version: number }[]>`
      SELECT version FROM canvas_documents WHERE id = ${canvasId}`;
    expect(v2!.version).toBe(v!.version);
  });

  it('AC-08: a pinned plan_version asset without plan_version is 400 and no row is written', async () => {
    const count = async () =>
      (
        await h.db.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM project_assets WHERE project_id = ${projectId} AND pinned`
      )[0]!.n;
    const before = await count();
    const r = await as(ho.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'plan_version', plan_id: planId, pinned: true },
        randomUUID(),
      )
      .expect(400);
    expect(codeOf(r.body)).toBe('VALIDATION_FAILED');
    expect(await count()).toBe(before);
    // With its version it is written pinned.
    await as(pro.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'plan_version', plan_id: planId, plan_version: 1, pinned: true },
        randomUUID(),
      )
      .expect(201);
    expect(await count()).toBe(before + 1);
  });
});

describe('jobs hang from the home project (AC-04, GET /home-projects/:id/jobs)', () => {
  beforeEach(async () => {
    await closeOpen();
  });

  it('AC-04: a home project owned by another homeowner is 409 PROJECT_MISMATCH and no job is made', async () => {
    const before = await jobsOf(conv);
    const r = await createJob({ title: 'Kitchen', home_project_id: otherProjectId }).expect(409);
    expect(codeOf(r.body)).toBe('PROJECT_MISMATCH');
    const unknown = await createJob({ title: 'Kitchen', home_project_id: randomUUID() }).expect(
      404,
    );
    expect(codeOf(unknown.body)).toBe('PROJECT_NOT_FOUND');
    expect(await jobsOf(conv)).toEqual(before);
  });

  it('a job made with the homeowner’s project is linked, audited and listed for members', async () => {
    const r = await createJob({ title: 'Kitchen and living', home_project_id: projectId }).expect(
      201,
    );
    const jobId = r.body.id as string;
    expect((await jobsOf(conv)).find((j) => j.id === jobId)?.home_project_id).toBe(projectId);
    const [a] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
       WHERE action = 'project.home_project_link' AND entity_id = ${jobId}`;
    expect(a!.n).toBe(1);
    for (const who of [ho, pro, viewer]) {
      const jobs = HomeProjectJobList.parse(
        (await as(who.token).get(`/home-projects/${projectId}/jobs`).expect(200)).body,
      );
      expect(jobs.data.find((j) => j.id === jobId)).toMatchObject({
        title: 'Kitchen and living',
        status: 'proposed',
        accepted_estimate_version: null,
      });
    }
    const s = await as(stranger.token).get(`/home-projects/${projectId}/jobs`).expect(404);
    expect(codeOf(s.body)).toBe('PROJECT_NOT_FOUND');
  });

  it('once the requirement is on, a job without a home project is refused', async () => {
    await setting('projects.job_home_project', { enabled: true });
    try {
      const r = await createJob({ title: 'No project' }).expect(400);
      expect(codeOf(r.body)).toBe('VALIDATION_FAILED');
    } finally {
      await setting('projects.job_home_project', { enabled: false });
    }
    await createJob({ title: 'Old app job' }).expect(201);
  });
});

describe('staff: jobs waiting for a home project, the link and the integrity counts', () => {
  const staff = (method: 'get' | 'post', path: string) => {
    const agent = request(server());
    const r = (
      method === 'get' ? agent.get(`${API}/admin${path}`) : agent.post(`${API}/admin${path}`)
    )
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', staffCookie);
    return method === 'get'
      ? r.set('X-Access-Reason', encodeURIComponent('Backfill review W0.03'))
      : r.set('X-Action-Reason', encodeURIComponent('Homeowner confirmed the project'));
  };

  it('lists a job with no candidate, links it to the homeowner’s project, refuses another owner’s', async () => {
    await closeOpen();
    const job = (await createJob({ title: 'Waiting job' }).expect(201)).body.id as string;
    const list = AdminJobHomeLinkList.parse(
      (await staff('get', '/projects/home-links').expect(200)).body,
    );
    const row = list.data.find((j) => j.job_id === job)!;
    expect(row).toMatchObject({ state: 'unlinked', candidates: [] });
    expect(row.homeowner_projects.map((p) => p.id)).toContain(projectId);
    const [viewed] = await h.db.sql<{ reason: string }[]>`
      SELECT reason FROM audit_log WHERE action = 'project.home_links_view' ORDER BY created_at DESC LIMIT 1`;
    expect(viewed!.reason).toBe('Backfill review W0.03');

    const wrong = await staff('post', `/projects/${job}/home-project`)
      .send({ home_project_id: otherProjectId })
      .expect(409);
    expect(codeOf(wrong.body)).toBe('PROJECT_MISMATCH');
    await staff('post', `/projects/${job}/home-project`)
      .send({ home_project_id: projectId })
      .expect(200);
    const [linked] = await h.db.sql<{ home_project_id: string; reason: string }[]>`
      SELECT p.home_project_id, a.reason FROM projects p
        JOIN audit_log a ON a.entity_id = p.id AND a.action = 'project.home_project_link'
       WHERE p.id = ${job}`;
    expect(linked).toMatchObject({
      home_project_id: projectId,
      reason: 'Homeowner confirmed the project',
    });
    const after = AdminJobHomeLinkList.parse(
      (await staff('get', '/projects/home-links').expect(200)).body,
    );
    expect(after.data.find((j) => j.job_id === job)).toBeUndefined();
  });

  it('reads the integrity counts', async () => {
    const r = SpineIntegrity.parse((await staff('get', '/projects/integrity').expect(200)).body);
    expect(r.jobs.total).toBeGreaterThan(0);
    expect(r.pinned_without_version).toBe(0);
    expect(r.jobs.unexplained).toBe(0);
  });
});

describe('removal takes access away at once (AC-10)', () => {
  it('a removed viewer gets 404 on the plan, the canvas and the project', async () => {
    await as(viewer.token).get(`/plans/${planId}`).expect(200);
    const members = ProjectMemberList.parse(
      (await as(ho.token).get(`/home-projects/${projectId}/members`).expect(200)).body,
    );
    const kabir = members.data.find((m) => m.first_name === 'Kabir')!;
    await as(ho.token).del(`/home-projects/${projectId}/members/${kabir.id}`).expect(204);
    await as(viewer.token).get(`/plans/${planId}`).expect(404);
    await as(viewer.token).get(`/canvas/documents/${canvasId}`).expect(404);
    await as(viewer.token).get(`/home-projects/${projectId}`).expect(404);
    await as(viewer.token).get(`/home-projects/${projectId}/jobs`).expect(404);
  });
});
