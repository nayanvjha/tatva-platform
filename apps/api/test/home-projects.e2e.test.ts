import { HomeProjectDetail, HomeProjectList, PlanDetail, type PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, emptyRequirements } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { setWebSignin, webSignIn, webWrite, WEB_ORIGIN } from './web-member';

/**
 * BF-081 running DS-009: home projects above plans. Owner only, behind `features.plan_studio`,
 * archived means read-only, duplicate copies current versions only, delete is soft, limits come
 * from `limits.home_projects`, and the web session reaches every route with the CSRF check.
 */
let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
const BASE = '/api/v1/home-projects';
const server = () => h.app.getHttpServer();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(p).set(bearer(t)).send(b),
  patch: (p: string, b: object) => request(server()).patch(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(p).set(bearer(t)),
});

function room(name = 'Flat 4B'): PlanScene {
  return applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  const make = memberFactory(h, '97400');
  ho = await make('Home Owner', 'homeowner');
  await h.valkey.flushdb();
  other = await make('Other Person', 'homeowner');
  await setFlag('features.plan_studio', true);
});
afterAll(async () => {
  await h?.close();
});

describe('home projects', () => {
  it('switch off answers 404', async () => {
    await setFlag('features.plan_studio', false);
    await as(ho.token).get(BASE).expect(404);
    await as(ho.token).post(BASE, { name: 'Off' }).expect(404);
    await setFlag('features.plan_studio', true);
  });

  it('create, list, get, rename and save a brief and requirements', async () => {
    const created = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Our flat' }).expect(201)).body,
    );
    expect(created).toMatchObject({ name: 'Our flat', archived: false, plan_count: 0, plans: [] });
    const requirements = { ...emptyRequirements(), bedrooms: 2 };
    const saved = HomeProjectDetail.parse(
      (
        await as(ho.token)
          .patch(`${BASE}/${created.id}`, { name: 'Our new flat', requirements })
          .expect(200)
      ).body,
    );
    expect(saved.requirements?.bedrooms).toBe(2);
    await as(ho.token)
      .patch(`${BASE}/${created.id}`, { requirements: { ...requirements, bedrooms: 'two' } })
      .expect(400);
    const got = HomeProjectDetail.parse(
      (await as(ho.token).get(`${BASE}/${created.id}`).expect(200)).body,
    );
    expect(got.name).toBe('Our new flat');
    const list = HomeProjectList.parse((await as(ho.token).get(BASE).expect(200)).body);
    expect(list.items.map((p) => p.id)).toContain(created.id);
    await as(ho.token).patch(`${BASE}/${created.id}`, {}).expect(400);
  });

  it("`q` filters the owner's own list by a name substring (dp-search universal search)", async () => {
    const flat = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Juhu Flat Renovation' }).expect(201)).body,
    );
    const villa = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Lonavala Villa' }).expect(201)).body,
    );
    const matched = HomeProjectList.parse(
      (await as(ho.token).get(`${BASE}?q=juhu`).expect(200)).body,
    );
    expect(matched.items.map((p) => p.id)).toContain(flat.id);
    expect(matched.items.map((p) => p.id)).not.toContain(villa.id);
    // A wildcard character in the query is matched literally, not as a SQL wildcard.
    const literal = HomeProjectList.parse(
      (
        await as(ho.token)
          .get(`${BASE}?q=${encodeURIComponent('%')}`)
          .expect(200)
      ).body,
    );
    expect(literal.items).toHaveLength(0);
    // Another member's projects never leak into the search, same as the plain list.
    const otherHit = HomeProjectList.parse(
      (await as(other.token).get(`${BASE}?q=juhu`).expect(200)).body,
    );
    expect(otherHit.items).toHaveLength(0);
  });

  it('redacts phone numbers and emails from stored turn text', async () => {
    const created = HomeProjectDetail.parse(
      (
        await as(ho.token)
          .post(BASE, {
            name: 'Talked flat',
            design: {
              turns: [
                {
                  id: 't1',
                  at: '2026-11-16T10:00:00Z',
                  from: 'person',
                  text: 'Call me on 9876543210 or mail a@b.in about a 2BHK',
                },
              ],
              locks: [],
            },
          })
          .expect(201)
      ).body,
    );
    expect(created.design?.turns[0]?.text).toBe(
      'Call me on [removed] or mail [removed] about a 2BHK',
    );
  });

  it('POST /plans with a project links it; without one a project is made; owner mismatch is 404', async () => {
    const project = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Linked' }).expect(201)).body,
    );
    const plan = PlanDetail.parse(
      (
        await as(ho.token)
          .post('/api/v1/plans', { scene: room(), project_id: project.id })
          .expect(201)
      ).body,
    );
    expect(plan.project_id).toBe(project.id);
    const loose = PlanDetail.parse(
      (
        await as(ho.token)
          .post('/api/v1/plans', { scene: room('Loose') })
          .expect(201)
      ).body,
    );
    expect(loose.project_id).toBeTruthy();
    expect(loose.project_id).not.toBe(project.id);
    await as(other.token)
      .post('/api/v1/plans', { scene: room(), project_id: project.id })
      .expect(404);
    const filtered = (await as(ho.token).get(`/api/v1/plans?project_id=${project.id}`).expect(200))
      .body as {
      items: { id: string }[];
    };
    expect(filtered.items.map((p) => p.id)).toEqual([plan.id]);
    const detail = HomeProjectDetail.parse(
      (await as(ho.token).get(`${BASE}/${project.id}`).expect(200)).body,
    );
    expect(detail.plans.map((p) => p.id)).toEqual([plan.id]);
    expect(detail.plan_count).toBe(1);
  });

  it('archive blocks plan writes with 409; restore lifts it; lists hide archived', async () => {
    const project = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'To archive' }).expect(201)).body,
    );
    const plan = PlanDetail.parse(
      (
        await as(ho.token)
          .post('/api/v1/plans', { scene: room(), project_id: project.id })
          .expect(201)
      ).body,
    );
    await as(ho.token).post(`${BASE}/${project.id}/archive`).expect(200);
    await as(ho.token)
      .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: room('Edited') })
      .expect(409)
      .expect((r) => expect(r.body.error.code).toBe('PROJECT_ARCHIVED'));
    await as(ho.token).post('/api/v1/plans', { scene: room(), project_id: project.id }).expect(409);
    await as(ho.token).patch(`${BASE}/${project.id}`, { name: 'No' }).expect(409);
    const hidden = HomeProjectList.parse((await as(ho.token).get(BASE).expect(200)).body);
    expect(hidden.items.map((p) => p.id)).not.toContain(project.id);
    const shown = HomeProjectList.parse(
      (await as(ho.token).get(`${BASE}?archived=true`).expect(200)).body,
    );
    expect(shown.items.find((p) => p.id === project.id)?.archived).toBe(true);
    await as(ho.token).post(`${BASE}/${project.id}/restore`).expect(200);
    await as(ho.token)
      .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: room('Edited') })
      .expect(200);
  });

  it('duplicate copies current versions only and drops reviews', async () => {
    const project = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Source' }).expect(201)).body,
    );
    const plan = PlanDetail.parse(
      (
        await as(ho.token)
          .post('/api/v1/plans', { scene: room(), project_id: project.id })
          .expect(201)
      ).body,
    );
    await as(ho.token)
      .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: room('Second') })
      .expect(200);
    const copy = HomeProjectDetail.parse(
      (await as(ho.token).post(`${BASE}/${project.id}/duplicate`).expect(201)).body,
    );
    expect(copy.name).toBe('Copy of Source');
    expect(copy.plans).toHaveLength(1);
    expect(copy.plans[0]!.current_version).toBe(1);
    expect(copy.plans[0]!.title).toBe('Second');
    const copied = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${copy.plans[0]!.id}`).expect(200)).body,
    );
    expect(copied.scene.reviews).toEqual([]);
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'home_project.duplicate' AND entity_id = ${copy.id}`;
    expect(audit?.n).toBe(1);
  });

  it('delete soft-deletes the project and its plans', async () => {
    const project = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Gone' }).expect(201)).body,
    );
    const plan = PlanDetail.parse(
      (
        await as(ho.token)
          .post('/api/v1/plans', { scene: room(), project_id: project.id })
          .expect(201)
      ).body,
    );
    await as(ho.token).del(`${BASE}/${project.id}`).expect(204);
    await as(ho.token).get(`${BASE}/${project.id}`).expect(404);
    await as(ho.token).get(`/api/v1/plans/${plan.id}`).expect(404);
    const [row] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM home_plans WHERE id = ${plan.id}`;
    expect(row?.deleted).toBe(true);
  });

  it('another member gets 404 on every route', async () => {
    const project = HomeProjectDetail.parse(
      (await as(ho.token).post(BASE, { name: 'Mine' }).expect(201)).body,
    );
    const o = as(other.token);
    await o.get(`${BASE}/${project.id}`).expect(404);
    await o.patch(`${BASE}/${project.id}`, { name: 'x' }).expect(404);
    await o.post(`${BASE}/${project.id}/duplicate`).expect(404);
    await o.post(`${BASE}/${project.id}/archive`).expect(404);
    await o.post(`${BASE}/${project.id}/restore`).expect(404);
    await o.del(`${BASE}/${project.id}`).expect(404);
    const list = HomeProjectList.parse((await o.get(BASE).expect(200)).body);
    expect(list.items.map((p) => p.id)).not.toContain(project.id);
  });

  it('limits come from limits.home_projects, and the list pages with a cursor', async () => {
    await h.db
      .sql`UPDATE settings SET value = '{"projects_per_user":3,"plans_per_project":1}'::jsonb
                   WHERE key = 'limits.home_projects'`;
    const fresh = await memberFactory(h, '97410')('Limit Person', 'homeowner');
    const a = HomeProjectDetail.parse(
      (await as(fresh.token).post(BASE, { name: 'A' }).expect(201)).body,
    );
    await as(fresh.token).post(BASE, { name: 'B' }).expect(201);
    await as(fresh.token).post(BASE, { name: 'C' }).expect(201);
    await as(fresh.token)
      .post(BASE, { name: 'D' })
      .expect(422)
      .expect((r) => expect(r.body.error.code).toBe('DESIGN_LIMIT_REACHED'));
    await as(fresh.token).post('/api/v1/plans', { scene: room(), project_id: a.id }).expect(201);
    await as(fresh.token).post('/api/v1/plans', { scene: room(), project_id: a.id }).expect(422);
    const page1 = HomeProjectList.parse(
      (await as(fresh.token).get(`${BASE}?limit=2`).expect(200)).body,
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.next_cursor).toBeTruthy();
    const page2 = HomeProjectList.parse(
      (await as(fresh.token).get(`${BASE}?limit=2&cursor=${page1.next_cursor}`).expect(200)).body,
    );
    expect(page2.items).toHaveLength(1);
    expect(page2.next_cursor).toBeNull();
    await as(fresh.token).get(`${BASE}?cursor=nonsense`).expect(400);
    await h.db
      .sql`UPDATE settings SET value = '{"projects_per_user":20,"plans_per_project":10}'::jsonb
                   WHERE key = 'limits.home_projects'`;
  });

  it('the web session reaches the routes, and cookie writes need the CSRF header', async () => {
    await setWebSignin(h, true);
    const web = await webSignIn(h, '9741199999');
    await request(server())
      .post(BASE)
      .set('Cookie', web.cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'x' })
      .expect(403);
    await webWrite(h, web, 'post', BASE).send({ name: 'From the web' }).expect(201);
    const list = HomeProjectList.parse(
      (await request(server()).get(BASE).set('Cookie', web.cookie).expect(200)).body,
    );
    expect(list.items[0]!.name).toBe('From the web');
    await setWebSignin(h, false);
  });
});

describe('plans with the web session (DS-010)', () => {
  it('PUT /plans/:id with the cookie needs the CSRF header, and with it behaves as bearer', async () => {
    await setWebSignin(h, true);
    const web = await webSignIn(h, '9741299999');
    const created = PlanDetail.parse(
      (await webWrite(h, web, 'post', '/api/v1/plans').send({ scene: room() }).expect(201)).body,
    );
    await request(server())
      .put(`/api/v1/plans/${created.id}`)
      .set('Cookie', web.cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ base_version: 1, scene: room('Edited') })
      .expect(403);
    const saved = PlanDetail.parse(
      (
        await webWrite(h, web, 'put', `/api/v1/plans/${created.id}`)
          .send({ base_version: 1, scene: room('Edited') })
          .expect(200)
      ).body,
    );
    expect(saved.current_version).toBe(2);
    await webWrite(h, web, 'put', `/api/v1/plans/${created.id}`)
      .send({ base_version: 1, scene: room('Stale') })
      .expect(409);
    const got = await request(server())
      .get(`/api/v1/plans/${created.id}`)
      .set('Cookie', web.cookie)
      .expect(200);
    expect(got.body.current_version).toBe(2);
    await setWebSignin(h, false);
  });
});
