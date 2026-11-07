import {
  GeneratePlanResult,
  PlanDetail,
  PlanList,
  PlanStatus,
  type PlanScene,
} from '@tatva/contracts';
import { DEFAULT_BRIEF, applyPlanCommand, createBlankPlan, planLength } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Plan Studio API (PS1.6, 32-AI-DESIGN-STUDIO/03 §2, §7, §11) against the real database: the
 * switch, owner-only access, deterministic generation, and the server as the authority on
 * provenance, findings, reviews and the status ladder.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BASE = '/api/v1/plans';
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));

function room(): PlanScene {
  return applyPlanCommand(createBlankPlan('Flat 4B'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
}

/** A plan at the PS-1 limits (DS-002-A): 800 nodes in 20 rows of 40, 400 walls along the rows,
 * 200 windows and 100 rooms. About 140 KB of JSON, over the 64 KB global body limit. */
function atLimits(): PlanScene {
  const p = createBlankPlan('Limits', { width_mm: 30_000, depth_mm: 20_000, source: 'user' });
  const prov = planLength(600, 'user').provenance;
  for (let i = 0; i < 800; i++)
    p.nodes.push({ id: `n${i + 1}`, x_mm: (i % 40) * 600, y_mm: Math.floor(i / 40) * 1_000 });
  let w = 0;
  for (let i = 0; i < 800 && w < 400; i++) {
    if (i % 40 === 39) continue;
    w++;
    p.walls.push({
      id: `w${w}`,
      a: `n${i + 1}`,
      b: `n${i + 2}`,
      thickness_mm: 115,
      kind: 'interior',
      length: prov,
    });
  }
  for (let i = 0; i < 200; i++)
    p.openings.push({
      id: `o${i + 1}`,
      wall_id: `w${i + 1}`,
      kind: 'window',
      offset_mm: 300,
      width_mm: 300,
      height_mm: 600,
      sill_mm: 900,
      swing: 'none',
      side: 1,
      provenance: prov,
    });
  for (let i = 0; i < 100; i++)
    p.rooms.push({
      id: `r${i + 1}`,
      name: `Room ${i + 1}`,
      type: 'other',
      anchor: { x_mm: i * 100 + 50, y_mm: 500 },
    });
  return p;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9898');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Kavya Iyer', 'homeowner');
  other = await k.homeowner('Rohan Das', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('plan studio API', () => {
  it('1. answers 404 everywhere but status while the switch is off (seed 031 default)', async () => {
    await setFlag('features.plan_studio', false);
    try {
      const s = PlanStatus.parse((await request(server()).get(`${BASE}/status`).expect(200)).body);
      expect(s).toEqual({ enabled: false });
      expect((await get(ho.token, BASE)).status).toBe(404);
      const post = await request(server()).post(BASE).set(bearer(ho.token)).send({ scene: room() });
      expect(post.status).toBe(404);
    } finally {
      await setFlag('features.plan_studio', true);
    }
  });

  it('2. needs a session for plans', async () => {
    expect((await request(server()).get(BASE)).status).toBe(401);
  });

  it('3. stores a plan with the server findings and status; strips client reviews and site-verified claims', async () => {
    const scene = room();
    const claimed: PlanScene = {
      ...scene,
      walls: scene.walls.map((w) => ({ ...w, length: { ...w.length, source: 'site_verified' } })),
      reviews: [
        {
          step: 'execution_approved',
          by_user_id: null,
          by_name: 'Anyone',
          at: '2026-11-06T10:00:00.000Z',
          version: 1,
          note: null,
        },
      ],
    };
    const res = await request(server()).post(BASE).set(bearer(ho.token)).send({ scene: claimed });
    expect(res.status).toBe(201);
    const plan = PlanDetail.parse(res.body);
    expect(plan.current_version).toBe(1);
    expect(plan.scene.reviews).toEqual([]);
    expect(plan.scene.walls.every((w) => w.length.source === 'sensor')).toBe(true);
    expect(plan.ladder.find((s) => s.step === 'execution_approved')!.reached).toBe(false);
    // A 3 m by 3 m bedroom is under the HBC 9.5 m² habitable minimum once walls are taken off.
    expect(plan.findings.some((f) => f.rule_id === 'RM-01' && f.basis === 'regulation')).toBe(true);
    expect(plan.status).toBe('geometry_validated');

    const list = PlanList.parse((await get(ho.token, BASE).expect(200)).body);
    expect(list.items.map((i) => i.id)).toContain(plan.id);
    // Another member sees nothing and gets 404 for the id.
    expect(PlanList.parse((await get(other.token, BASE).expect(200)).body).items).toEqual([]);
    expect((await get(other.token, `${BASE}/${plan.id}`)).status).toBe(404);
  });

  it('4. saves a new version and refuses a stale base version', async () => {
    const created = PlanDetail.parse(
      (await request(server()).post(BASE).set(bearer(ho.token)).send({ scene: room() }).expect(201))
        .body,
    );
    const renamed = { ...created.scene, name: 'Flat 4B, option 2' };
    const saved = PlanDetail.parse(
      (
        await request(server())
          .put(`${BASE}/${created.id}`)
          .set(bearer(ho.token))
          .send({ base_version: 1, scene: renamed })
          .expect(200)
      ).body,
    );
    expect(saved.current_version).toBe(2);
    expect(saved.title).toBe('Flat 4B, option 2');
    const stale = await request(server())
      .put(`${BASE}/${created.id}`)
      .set(bearer(ho.token))
      .send({ base_version: 1, scene: renamed });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('DESIGN_VERSION_CONFLICT');
    await request(server()).delete(`${BASE}/${created.id}`).set(bearer(ho.token)).expect(204);
    expect((await get(ho.token, `${BASE}/${created.id}`)).status).toBe(404);
  });

  it('5. rejects a malformed plan with 400', async () => {
    const bad = { ...room(), walls: [{ id: 'w1', a: 'x', b: 'x', thickness_mm: 10 }] };
    const res = await request(server()).post(BASE).set(bearer(ho.token)).send({ scene: bad });
    expect(res.status).toBe(400);
  });

  it('6. generates three deterministic layouts without storing anything, or refuses with the reason', async () => {
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief: { ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2 } })
          .expect(200)
      ).body,
    );
    expect(res.variants.map((v) => v.key)).toEqual(['A', 'B', 'C']);
    expect(res.variants.every((v) => !v.findings.some((f) => f.severity === 'error'))).toBe(true);
    const refused = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({
            brief: {
              ...DEFAULT_BRIEF,
              bedrooms: 4,
              bathrooms: 4,
              plot_width_mm: 6_000,
              plot_depth_mm: 7_000,
            },
          })
          .expect(200)
      ).body,
    );
    expect(refused.variants).toEqual([]);
    expect(refused.refused).toMatch(/need|small/);
  });
  it('7. saves a plan at the PS-1 limits; the 2.2 MB limit is for plan writes only (DS-002-A)', async () => {
    const scene = atLimits();
    expect(JSON.stringify({ scene }).length).toBeGreaterThan(64 * 1024);
    const created = PlanDetail.parse(
      (await request(server()).post(BASE).set(bearer(ho.token)).send({ scene }).expect(201)).body,
    );
    expect(created.scene.walls).toHaveLength(400);
    const saved = await request(server())
      .put(`${BASE}/${created.id}`)
      .set(bearer(ho.token))
      .send({ base_version: 1, scene: { ...created.scene, name: 'Limits, option 2' } });
    expect(saved.status).toBe(200);
    await request(server()).delete(`${BASE}/${created.id}`).set(bearer(ho.token)).expect(204);

    // Over 2.2 MB on a plan route: 413 with the standard envelope.
    const huge = await request(server())
      .put(`${BASE}/${created.id}`)
      .set(bearer(ho.token))
      .set('content-type', 'application/json')
      .send(JSON.stringify({ base_version: 2, scene: { pad: 'x'.repeat(2_300_000) } }));
    expect(huge.status).toBe(413);
    expect(huge.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(huge.body.error.details.max_bytes).toBe(2_200_000);

    // Every other route keeps 64 KB, including the plan brief route.
    for (const path of ['/api/v1/boards', `${BASE}/generate`]) {
      const other = await request(server())
        .post(path)
        .set(bearer(ho.token))
        .set('content-type', 'application/json')
        .send(JSON.stringify({ pad: 'x'.repeat(100 * 1024) }));
      expect(other.status, path).toBe(413);
      expect(other.body.error.details.max_bytes, path).toBe(64 * 1024);
    }
  });
});
