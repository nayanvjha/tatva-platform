import { randomUUID } from 'node:crypto';
import { AdaptResult, BenchProposal, type DesignScene } from '@tatva/contracts';
import { createBlankScene, measurement, objectFromLibrary } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * TB-7 bench options and living-room adapt (TB7.2; D-TB-46 to D-TB-48; 27/17 TC-03, TC-04, M-6)
 * against the real database: options for one wall or part of it, misses never offered, owner only,
 * switch off 404, and living-room candidates from adapt.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BASE = '/api/v1/design';
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const bench = (token: string, id: string, body: object) =>
  request(server()).post(`${BASE}/projects/${id}/bench-options`).set(bearer(token)).send(body);

function living(withTv = false): DesignScene {
  const m = (mm: number) => measurement(mm, 'tape', { onSite: true });
  const scene = createBlankScene({
    name: 'Our living room',
    roomType: 'living',
    width: m(4_200),
    depth: m(5_500),
    ceilingHeight: m(2_900),
  });
  scene.room.openings.push({
    id: 'door-1',
    kind: 'door',
    wall: 'south',
    offset_mm: 300,
    width: m(900),
    height_mm: 2_100,
    sill_mm: 0,
    swing: 'in_right',
  });
  if (withTv) {
    const tv = objectFromLibrary('tv-unit-1800', 'tv-1', 4_200 - 200, 850 + 900);
    scene.objects.push({ ...tv, rotation_deg: 90 });
  }
  return scene;
}

async function project(scene: DesignScene): Promise<string> {
  const res = await request(server())
    .post(`${BASE}/projects`)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ title: 'Living', room_type: 'living' })
    .expect(201);
  const id = res.body.id as string;
  await request(server())
    .put(`${BASE}/projects/${id}/scene`)
    .set(bearer(ho.token))
    .send({ base_version: 0, scene })
    .expect(200);
  return id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9885');
  await setFlag('features.design_studio', true);
  ho = await k.homeowner('Priya Malhotra', 'homeowner');
  other = await k.homeowner('Kabir Rao', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('POST /design/projects/{id}/bench-options (D-TB-46)', () => {
  it('answers three options for a wall, one recommended, and saves nothing', async () => {
    const id = await project(living());
    const p = BenchProposal.parse(
      (await bench(ho.token, id, { wall: 'west', users: 2 }).expect(200)).body,
    );
    expect(p.options.map((o) => o.key)).toEqual(['A', 'B', 'C']);
    expect(p.options.filter((o) => o.recommended)).toHaveLength(1);
    expect(p.assumptions.seat_width_comfortable_mm).toBe(600);
    const versions = await request(server())
      .get(`${BASE}/projects/${id}/versions`)
      .set(bearer(ho.token))
      .expect(200);
    expect(versions.body.items).toHaveLength(1);
  });

  it('beside a TV, an 850 mm run offers neither 3 ft nor 4 ft and says by how much (TC-04)', async () => {
    const id = await project(living(true));
    const p = BenchProposal.parse(
      (
        await bench(ho.token, id, {
          wall: 'east',
          users: 2,
          segment: { from_mm: 0, to_mm: 850 },
        }).expect(200)
      ).body,
    );
    const [a, b] = p.options;
    expect(a!.object).toBeNull();
    expect(a!.shortfall_mm).toBe(64);
    expect(b!.shortfall_mm).toBe(369);
    expect(a!.recommended || b!.recommended).toBe(false);
  });

  it('refuses a bad body, another person, an empty project and the switch off', async () => {
    const id = await project(living());
    await bench(ho.token, id, { wall: 'up' }).expect(400);
    await bench(ho.token, id, { wall: 'east', segment: { from_mm: 900, to_mm: 100 } }).expect(400);
    expect(errorOf((await bench(other.token, id, { wall: 'east' }).expect(404)).body).code).toBe(
      'DESIGN_PROJECT_NOT_FOUND',
    );
    const empty = await request(server())
      .post(`${BASE}/projects`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ title: 'Empty', room_type: 'living' })
      .expect(201);
    expect(errorOf((await bench(ho.token, empty.body.id, { wall: 'east' })).body).code).toBe(
      'DESIGN_ROOM_REQUIRED',
    );
    await setFlag('features.design_studio', false);
    try {
      await bench(ho.token, id, { wall: 'east' }).expect(404);
    } finally {
      await setFlag('features.design_studio', true);
    }
  });
});

describe('POST /design/projects/{id}/adapt for a living room (M-6, D-TB-48)', () => {
  it('answers living-room candidates with a sofa and a coffee table and no errors', async () => {
    const id = await project(living());
    const r = AdaptResult.parse(
      (
        await request(server())
          .post(`${BASE}/projects/${id}/adapt`)
          .set(bearer(ho.token))
          .send({})
          .expect(200)
      ).body,
    );
    expect(r.candidates.length).toBeGreaterThanOrEqual(1);
    for (const c of r.candidates) {
      expect(c.validation.errors).toBe(0);
      expect(c.scene.objects.map((o) => o.category)).toEqual(
        expect.arrayContaining(['sofa', 'coffee_table']),
      );
    }
  });
});
