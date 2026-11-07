import {
  GeneratePlanResult,
  PlanDetail,
  PlanList,
  PlanStatus,
  type PlanScene,
} from '@tatva/contracts';
import { DEFAULT_BRIEF, applyPlanCommand, createBlankPlan } from '@tatva/design';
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
});
