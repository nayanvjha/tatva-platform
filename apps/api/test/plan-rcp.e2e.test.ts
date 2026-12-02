import { ErrorEnvelope, PlanDetail, PlanMember, type PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W2.07: `GET /plans/:id/versions/:v/views/rcp?level=` serves the reflected ceiling plan
 * of a saved version as SVG. AC-05 404 while `features.plan_ceilings` is off; AC-06 a viewer cannot
 * save a cove; a stranger gets the version read's answer; room names are escaped.
 */
let h: Harness;
const PREFIX = '97565';
const phoneOf = (seq: number) => `${PREFIX}${String(seq).padStart(5, '0')}`;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
});
const textOf = (r: { body: unknown; text?: string }) =>
  Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.text ?? '');
const codeOf = (r: { body: unknown; text?: string }) => {
  const body: unknown = Buffer.isBuffer(r.body) ? JSON.parse(textOf(r)) : r.body;
  return ErrorEnvelope.parse(body).error.code;
};
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

function scene(name = '<b>Bed & "Study"</b>'): PlanScene {
  return applyPlanCommand(createBlankPlan('Ceiling home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_230,
    h_mm: 3_230,
    name,
    room_type: 'master_bedroom',
  });
}

let planId: string;
let levelId: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  viewer = await make('Kabir Singh', 'homeowner');
  await h.valkey.flushdb();
  stranger = await make('Ravi Kumar', 'homeowner');
  await h.valkey.flushdb();
  await setFlag('features.plan_studio', true);
  await setFlag('features.plan_ceilings', true);
  const base = scene();
  levelId = base.levels[0]!.id;
  const withCove = applyPlanCommand(base, {
    type: 'add_ceiling_feature',
    room_id: base.rooms[0]!.id,
    kind: 'cove',
    offset_mm: 300,
    depth_mm: 150,
    id: 'cove1',
  });
  planId = PlanDetail.parse(
    (await as(owner.token).post('/api/v1/plans', { scene: withCove }).expect(201)).body,
  ).id;
  const m = PlanMember.parse(
    (
      await as(owner.token)
        .post(`/api/v1/plans/${planId}/members`, { phone: phoneOf(1), role: 'viewer' })
        .expect(201)
    ).body,
  );
  await as(viewer.token).post(`/api/v1/plan-invites/${m.id}/accept`).expect(200);
});

afterAll(async () => {
  await h?.close();
});

const rcp = (token: string, version = 1, level = levelId) =>
  as(token).get(`/api/v1/plans/${planId}/versions/${version}/views/rcp?level=${level}`);

describe('W2.07 reflected ceiling plan', () => {
  it('serves the RCP with the cove, the height tag and the no-lighting legend', async () => {
    const r = await rcp(owner.token).expect(200);
    expect(r.headers['content-type']).toMatch(/^image\/svg\+xml/);
    const svg = textOf(r);
    expect(svg).toContain('Reflected ceiling plan, seen from below');
    expect(svg).toContain('class="cove"');
    expect(svg).toMatch(/CH \d/);
    expect(svg).toContain('Lighting points are not modelled');
  });

  it('escapes a room name with markup', async () => {
    const svg = textOf(await rcp(owner.token).expect(200));
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;Bed &amp; &quot;Study&quot;&lt;/b&gt;');
  });

  it('a viewer reads the RCP; an unknown level or version is 404', async () => {
    await rcp(viewer.token).expect(200);
    expect(codeOf(await rcp(owner.token, 1, 'nope').expect(404))).toBe('NOT_FOUND');
    await rcp(owner.token, 9).expect(404);
  });

  it('AC-06: a viewer cannot save a ceiling feature; the plan keeps one cove', async () => {
    const current = PlanDetail.parse(
      (await as(owner.token).get(`/api/v1/plans/${planId}`).expect(200)).body,
    );
    const more = applyPlanCommand(current.scene, {
      type: 'add_ceiling_feature',
      room_id: current.scene.rooms[0]!.id,
      kind: 'drop',
      offset_mm: 600,
      depth_mm: 100,
    });
    const r = await as(viewer.token).put(`/api/v1/plans/${planId}`, {
      base_version: current.current_version,
      scene: more,
    });
    // Plans hide what a member may not change: a refused save answers as the plan routes do.
    expect([403, 404]).toContain(r.status);
    const after = PlanDetail.parse(
      (await as(owner.token).get(`/api/v1/plans/${planId}`).expect(200)).body,
    );
    expect(after.scene.rooms[0]!.ceiling_features).toHaveLength(1);
  });

  it('a stranger gets the same answer as the version read', async () => {
    const read = await as(stranger.token).get(`/api/v1/plans/${planId}/versions/1`);
    const r = await rcp(stranger.token);
    expect(r.status).toBe(read.status);
    expect(codeOf(r)).toBe(codeOf(read));
  });

  it('a save with a cove finish not allowed on ceilings is refused', async () => {
    const current = PlanDetail.parse(
      (await as(owner.token).get(`/api/v1/plans/${planId}`).expect(200)).body,
    );
    const bad: PlanScene = {
      ...current.scene,
      rooms: current.scene.rooms.map((rm) => ({
        ...rm,
        ceiling_features: [
          { id: 'cove1', kind: 'cove', offset_mm: 300, depth_mm: 150, finish: 'no-such-finish' },
        ],
      })),
    };
    const r = await as(owner.token).put(`/api/v1/plans/${planId}`, {
      base_version: current.current_version,
      scene: bad,
    });
    expect(r.status).toBe(400);
  });

  it('AC-05: with features.plan_ceilings off the route is 404', async () => {
    await setFlag('features.plan_ceilings', false);
    try {
      const r = await rcp(owner.token).expect(404);
      expect(codeOf(r)).toBe('NOT_FOUND');
    } finally {
      await setFlag('features.plan_ceilings', true);
    }
  });
});
