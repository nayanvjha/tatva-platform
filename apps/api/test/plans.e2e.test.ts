import {
  GeneratePlanResult,
  PlanDetail,
  PlanList,
  PlanStatus,
  type PlanFurniture,
  type PlanScene,
} from '@tatva/contracts';
import {
  DEFAULT_BRIEF,
  applyPlanCommand,
  createBlankPlan,
  downgradePlan,
  generateHome,
  makeSite,
  PLAN_GENERATOR_VERSION,
  regressionCases,
  nationalRuleSet,
  planLength,
  rectSite,
  provenance,
} from '@tatva/design';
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
    p.nodes.push({
      id: `n${i + 1}`,
      level_id: 'l1',
      x_mm: (i % 40) * 600,
      y_mm: Math.floor(i / 40) * 1_000,
    });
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
      level_id: 'l1',
      name: `Room ${i + 1}`,
      type: 'other',
      anchor: { x_mm: i * 100 + 50, y_mm: 500 },
      finishes: null,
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
          // BF-043: v1 (the setting's default here) shows no layout with a room under its
          // minimum, so this asks for v2, the engine `generateHome` defaults to.
          .send({ brief: { ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2 }, engine: 'v2' })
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
    expect(refused.cannot_fit?.cause).toBe('too_small');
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

    // Every other route keeps 64 KB, including the plan brief route and the room designer's
    // scene save (DS-006).
    for (const [method, path] of [
      ['post', '/api/v1/boards'],
      ['post', `${BASE}/generate`],
      ['put', '/api/v1/design/projects/00000000-0000-4000-8000-000000000000/scene'],
    ] as const) {
      const agent = request(server());
      const other = await (method === 'post' ? agent.post(path) : agent.put(path))
        .set(bearer(ho.token))
        .set('content-type', 'application/json')
        .send(JSON.stringify({ pad: 'x'.repeat(100 * 1024) }));
      expect(other.status, path).toBe(413);
      expect(other.body.error.details.max_bytes, path).toBe(64 * 1024);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// DS-006: plan-1 and plan-2 in, plan-2 out; stored plan-1 rows are read, never rewritten.

const sofa = (id: string, level_id: string): PlanFurniture => ({
  id,
  level_id,
  item: { kind: 'demo_template', ref: 'sofa-3', variant_ref: null, label: 'Sofa' },
  category: 'sofa',
  x_mm: 1_500,
  y_mm: 1_500,
  rotation_deg: 90,
  size: { width_mm: 2_000, depth_mm: 900, height_mm: 800, source: 'demo_template', note: null },
  elevation_mm: 0,
  front_access: 'seat',
  floor_layer: false,
  layer_id: null,
  locked: false,
});

/** Two levels, a box on each, furniture and a note: every plan-2 part this prompt stores. */
function twoStoreys(): PlanScene {
  const blank = createBlankPlan('Duplex');
  let p: PlanScene = {
    ...blank,
    levels: [
      ...blank.levels,
      {
        id: 'l2',
        name: 'First floor',
        order: 1,
        elevation: { value_mm: 3_150, provenance: provenance('user', 3_150) },
        wall_height: null,
        slab_mm: 150,
        underlay: null,
      },
    ],
  };
  for (const level_id of ['l1', 'l2'])
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
      level_id,
    });
  return {
    ...p,
    furniture: [sofa('f1', 'l1'), sofa('f2', 'l2')],
    annotations: [
      {
        id: 'a1',
        level_id: 'l2',
        kind: 'room_note',
        at: { x_mm: 1_000, y_mm: 1_000 },
        text: 'Window seat here',
        target_id: p.rooms.find((r) => r.level_id === 'l2')!.id,
        rotation_deg: 0,
        size: 'medium',
        layer_id: null,
      },
    ],
  };
}

describe('plan-2 (DS-006)', () => {
  const create = (scene: unknown) =>
    request(server()).post(BASE).set(bearer(ho.token)).send({ scene });

  it('8. accepts a plan-1 and answers with the same plan as plan-2', async () => {
    const v1 = downgradePlan(room())!;
    expect(v1.schema).toBe('plan-1');
    const res = await create(v1);
    expect(res.status).toBe(201);
    const plan = PlanDetail.parse(res.body);
    expect(plan.scene.schema).toBe('plan-2');
    expect(downgradePlan(plan.scene)).toEqual(v1);
    const [row] = await h.db.sql<{ schema: string }[]>`
      SELECT scene->>'schema' AS schema FROM home_plan_versions WHERE plan_id = ${plan.id}`;
    expect(row!.schema).toBe('plan-2');
  });

  it('9. round-trips a plan-2 with two levels, furniture and a note', async () => {
    const scene = twoStoreys();
    const plan = PlanDetail.parse((await create(scene).expect(201)).body);
    expect(plan.scene.levels.map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(plan.scene.furniture).toEqual(scene.furniture);
    expect(plan.scene.annotations).toEqual(scene.annotations);
    expect(plan.scene.nodes).toEqual(scene.nodes);
    // Checks ran per level: two closed rooms, no overlap finding across levels.
    expect(plan.findings.some((f) => f.rule_id === 'PL-GEO-02')).toBe(false);
    expect(plan.findings.some((f) => f.rule_id === 'PL-GEO-01')).toBe(false);
    const again = PlanDetail.parse((await get(ho.token, `${BASE}/${plan.id}`).expect(200)).body);
    expect(again.scene).toEqual(plan.scene);
  });

  it('10. downgrades client site-verified claims on furniture sizes, north and levels', async () => {
    const scene = twoStoreys();
    const claimed: PlanScene = {
      ...scene,
      north: { bearing_deg: 0, source: 'site_verified', note: null },
      furniture: scene.furniture.map((f) => ({
        ...f,
        size: { ...f.size, source: 'site_verified' },
      })),
      levels: scene.levels.map((l) =>
        l.id === 'l2'
          ? {
              ...l,
              elevation: { value_mm: 3_150, provenance: provenance('site_verified', 3_150) },
            }
          : l,
      ),
    };
    const plan = PlanDetail.parse((await create(claimed).expect(201)).body);
    expect(plan.scene.north!.source).toBe('user');
    expect(plan.scene.furniture.every((f) => f.size.source === 'user')).toBe(true);
    expect(plan.scene.levels[1]!.elevation.provenance!.source).toBe('sensor');
  });

  it('11. reads a stored plan-1 row as plan-2 and saves over it, leaving the old row as it was', async () => {
    const plan = PlanDetail.parse((await create(room()).expect(201)).body);
    const v1 = downgradePlan(plan.scene)!;
    // A row written before DS-006 (inserted directly, as PS-1 stored it). W0.02 (FD-04): stored
    // versions are frozen, so it is written as version 2 and made current.
    await h.db.sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      SELECT plan_id, 2, ${JSON.stringify(v1)}::jsonb, findings, errors, warnings, status, created_by
        FROM home_plan_versions WHERE plan_id = ${plan.id} AND version = 1`;
    await h.db.sql`UPDATE home_plans SET current_version = 2 WHERE id = ${plan.id}`;
    const read = PlanDetail.parse((await get(ho.token, `${BASE}/${plan.id}`).expect(200)).body);
    expect(read.scene.schema).toBe('plan-2');
    expect(downgradePlan(read.scene)).toEqual(v1);
    const saved = PlanDetail.parse(
      (
        await request(server())
          .put(`${BASE}/${plan.id}`)
          .set(bearer(ho.token))
          .send({ base_version: 2, scene: { ...v1, name: 'Flat 4B, saved again' } })
          .expect(200)
      ).body,
    );
    expect(saved.current_version).toBe(3);
    expect(saved.scene.schema).toBe('plan-2');
    const rows = await h.db.sql<{ version: number; schema: string }[]>`
      SELECT version, scene->>'schema' AS schema FROM home_plan_versions
       WHERE plan_id = ${plan.id} ORDER BY version`;
    expect(rows.map((r) => [r.version, r.schema])).toEqual([
      [1, 'plan-2'],
      [2, 'plan-1'],
      [3, 'plan-2'],
    ]);
  });

  it('12. rejects dangling references with 400 and field paths only', async () => {
    const scene = twoStoreys();
    const bad = {
      ...scene,
      annotations: [{ ...scene.annotations[0]!, target_id: 'gone1' }],
      furniture: [{ ...scene.furniture[0]!, level_id: 'l9' }],
    };
    const res = await create(bad);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).not.toContain('Window seat here');
  });

  it('13. saves a plan-2 near the per-plan limits through the plan write routes', async () => {
    const one = atLimits();
    const levels = ['l1', 'l2', 'l3'];
    const pre = (l: string, id: string) => (l === 'l1' ? id : `${l}${id}`);
    const big: PlanScene = {
      ...one,
      levels: levels.map((id, i) => ({
        ...one.levels[0]!,
        id,
        name: i === 0 ? one.levels[0]!.name : `Level ${i}`,
        order: i,
        elevation:
          i === 0
            ? one.levels[0]!.elevation
            : { value_mm: i * 3_150, provenance: provenance('user', i * 3_150) },
      })),
      nodes: levels.flatMap((l) => one.nodes.map((n) => ({ ...n, id: pre(l, n.id), level_id: l }))),
      walls: levels.flatMap((l) =>
        one.walls.map((w) => ({ ...w, id: pre(l, w.id), a: pre(l, w.a), b: pre(l, w.b) })),
      ),
      openings: levels.flatMap((l) =>
        one.openings.map((o) => ({ ...o, id: pre(l, o.id), wall_id: pre(l, o.wall_id) })),
      ),
      rooms: levels.flatMap((l) => one.rooms.map((r) => ({ ...r, id: pre(l, r.id), level_id: l }))),
      furniture: Array.from({ length: 600 }, (_, i) => sofa(`f${i}`, levels[i % 3]!)),
      annotations: Array.from({ length: 300 }, (_, i) => ({
        id: `a${i}`,
        level_id: 'l1',
        kind: 'room_note' as const,
        at: { x_mm: 1_000, y_mm: 1_000 },
        text: 'Keep the window sill at 900 mm for the desk.',
        target_id: `r${(i % 100) + 1}`,
        rotation_deg: 0,
        size: 'medium' as const,
        layer_id: null,
      })),
      dimensions: Array.from({ length: 600 }, (_, i) => ({
        id: `d${i}`,
        level_id: 'l1',
        kind: 'aligned' as const,
        a: { type: 'node' as const, node_id: `n${(i % 799) + 1}` },
        b: { type: 'point' as const, x_mm: 0, y_mm: 0 },
        offset_mm: -600,
        layer_id: null,
      })),
    };
    const bytes = Buffer.byteLength(JSON.stringify({ scene: big }));
    expect(bytes).toBeGreaterThan(600_000);
    const created = PlanDetail.parse((await create(big).expect(201)).body);
    expect(created.scene.walls).toHaveLength(1_200);
    expect(created.scene.furniture).toHaveLength(600);
    await request(server())
      .put(`${BASE}/${created.id}`)
      .set(bearer(ho.token))
      .send({ base_version: 1, scene: created.scene })
      .expect(200);
    await request(server()).delete(`${BASE}/${created.id}`).set(bearer(ho.token)).expect(204);
  });

  it('15. stores dimensions, notes and layer states through POST and PUT unchanged (DS-029)', async () => {
    let scene = room();
    const n = (x: number, y: number) => scene.nodes.find((q) => q.x_mm === x && q.y_mm === y)!.id;
    scene = applyPlanCommand(scene, {
      type: 'add_dimension',
      a: { type: 'node', node_id: n(0, 0) },
      b: { type: 'node', node_id: n(3_000, 0) },
      offset_mm: -600,
    });
    scene = applyPlanCommand(scene, {
      type: 'add_dimension',
      a: { type: 'point', x_mm: 0, y_mm: 3_500 },
      b: { type: 'point', x_mm: 1_500, y_mm: 3_500 },
      offset_mm: 0,
    });
    scene = applyPlanCommand(scene, {
      type: 'add_annotation',
      text: '<script>alert(1)</script> keep this wall',
      at: { x_mm: 1_500, y_mm: 1_000 },
      size: 'large',
      rotation_deg: 90,
      target_id: scene.rooms[0]!.id,
    });
    scene = applyPlanCommand(scene, { type: 'set_layer', layer: 'walls', locked: true });
    scene = applyPlanCommand(scene, { type: 'set_layer', layer: 'underlay', visible: false });
    const plan = PlanDetail.parse((await create(scene).expect(201)).body);
    expect(plan.scene.dimensions).toEqual(scene.dimensions);
    expect(plan.scene.annotations).toEqual(scene.annotations);
    expect(plan.scene.layers).toEqual(scene.layers);
    const moved = applyPlanCommand(plan.scene, {
      type: 'update_annotation',
      id: 'note1',
      patch: { text: 'Beam checked' },
    });
    const saved = PlanDetail.parse(
      (
        await request(server())
          .put(`${BASE}/${plan.id}`)
          .set(bearer(ho.token))
          .send({ base_version: 1, scene: moved })
          .expect(200)
      ).body,
    );
    const again = PlanDetail.parse((await get(ho.token, `${BASE}/${plan.id}`).expect(200)).body);
    expect(again.current_version).toBe(2);
    expect(again.scene.annotations[0]!.text).toBe('Beam checked');
    expect(again.scene.dimensions).toEqual(scene.dimensions);
    expect(again.scene.layers).toEqual(scene.layers);
    expect(saved.scene).toEqual(again.scene);
  });

  it('16. saves a triangular room with a 30 degree wall and a door on it (DS-013)', async () => {
    // A right-angled triangle whose long side runs from (0, 3000) up the sheet at 30 degrees.
    const A = { x: 0, y: 3_000 };
    const B = { x: 5_196, y: 3_000 };
    const C = { x: 5_196, y: 0 };
    let scene = createBlankPlan('Corner flat');
    for (const [a, b] of [
      [A, B],
      [B, C],
      [C, A],
    ] as const)
      scene = applyPlanCommand(scene, { type: 'add_wall', a, b });
    const slant = scene.walls.find((w) => {
      const na = scene.nodes.find((n) => n.id === w.a)!;
      const nb = scene.nodes.find((n) => n.id === w.b)!;
      return na.x_mm !== nb.x_mm && na.y_mm !== nb.y_mm;
    })!;
    scene = applyPlanCommand(scene, {
      type: 'add_opening',
      opening: {
        wall_id: slant.id,
        kind: 'door',
        offset_mm: 3_000,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const res = await create(scene);
    // W0.07 (AC-07): was [200, 201]; creating a plan answers 201.
    expect(res.status).toBe(201);
    const plan = PlanDetail.parse(res.body);
    expect(plan.scene.rooms).toHaveLength(1);
    expect(plan.findings.some((f) => f.rule_id === 'PL-GEO-01')).toBe(false);
    const door = plan.scene.openings[0]!.id;
    expect(
      plan.findings.some((f) => f.rule_id === 'PL-GEO-03' && f.element_ids.includes(door)),
    ).toBe(false);
  });

  it('17. saves a glass wall and a column; PL-COL-01 when the column stands on a door (DS-014)', async () => {
    let scene = applyPlanCommand(room(), {
      type: 'set_wall',
      id: room().walls[0]!.id,
      kind: 'glass',
    });
    const wall = scene.walls[1]!;
    scene = applyPlanCommand(scene, {
      type: 'add_opening',
      opening: {
        wall_id: wall.id,
        kind: 'door',
        offset_mm: 1_000,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const nodes = new Map(scene.nodes.map((n) => [n.id, n]));
    const a = nodes.get(wall.a)!;
    const b = nodes.get(wall.b)!;
    const len = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
    const at = {
      x_mm: Math.round(a.x_mm + ((b.x_mm - a.x_mm) * 1_000) / len),
      y_mm: Math.round(a.y_mm + ((b.y_mm - a.y_mm) * 1_000) / len),
    };
    scene = applyPlanCommand(scene, {
      type: 'add_column',
      ...at,
      width_mm: 300,
      depth_mm: 300,
      rotation_deg: 15,
    });
    const res = await create(scene);
    expect(res.status).toBe(201);
    const plan = PlanDetail.parse(res.body);
    expect(plan.scene.walls[0]!.kind).toBe('glass');
    expect(plan.scene.columns).toHaveLength(1);
    expect(plan.scene.columns[0]!.rotation_deg).toBe(15);
    const clash = plan.findings.find((f) => f.rule_id === 'PL-COL-01');
    expect(clash?.element_ids).toEqual([plan.scene.columns[0]!.id, plan.scene.openings[0]!.id]);
  });

  it('18. a plan-1 document with no columns still saves (DS-014)', async () => {
    const v1 = downgradePlan(room())!;
    expect('columns' in v1).toBe(false);
    const plan = PlanDetail.parse((await create(v1).expect(201)).body);
    expect(plan.scene.columns).toEqual([]);
  });

  // DS-015: floors and stairs. A ground floor box, the first floor copied from it, and a straight
  // stair with its opening cut in the first floor by the engine.
  const withStair = (): PlanScene => {
    let p = applyPlanCommand(createBlankPlan('Two floors'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 8_000,
      h_mm: 6_000,
      name: 'Living',
      room_type: 'living',
    });
    p = applyPlanCommand(p, {
      type: 'add_level',
      name: 'First floor',
      height_mm: 3_000,
      copy_from: 'l1',
      copy: 'all',
    });
    return applyPlanCommand(p, {
      type: 'add_stair',
      from_level_id: 'l1',
      x_mm: 1_000,
      y_mm: 5_500,
      width_mm: 1_000,
      going_mm: 250,
    });
  };

  it('19. saves a two-level plan with a stair; findings carry level_id; PL-VOID-01 absent (DS-015)', async () => {
    const scene = withStair();
    const res = await create(scene);
    expect(res.status).toBe(201);
    const plan = PlanDetail.parse(res.body);
    expect(plan.scene.stairs).toHaveLength(1);
    expect(plan.scene.voids).toHaveLength(1);
    expect(plan.findings.some((f) => f.rule_id === 'PL-VOID-01')).toBe(false);
    expect(plan.findings.length).toBeGreaterThan(0);
    expect(plan.findings.every((f) => typeof f.level_id === 'string')).toBe(true);
    // 16 risers in one straight flight: over the cited 12, a warning with its source.
    const flight = plan.findings.find((f) => f.rule_id === 'PL-STAIR-05')!;
    expect(flight).toMatchObject({ severity: 'warning', basis: 'regulation', level_id: 'l1' });
    expect(flight.source).toContain('Model Building Bye-Laws 2016');
  });

  it('20. without the opening above, the server reports PL-VOID-01 (DS-015)', async () => {
    const scene = { ...withStair(), voids: [] };
    const plan = PlanDetail.parse((await create(scene).expect(201)).body);
    const f = plan.findings.find((x) => x.rule_id === 'PL-VOID-01');
    expect(f).toMatchObject({ severity: 'error', level_id: 'l2' });
    expect(plan.status).not.toBe('geometry_validated');
  });

  it('21. a stair width marked site_verified without a review is downgraded to sensor (DS-015)', async () => {
    const scene = withStair();
    const claimed: PlanScene = {
      ...scene,
      stairs: scene.stairs.map((s) => ({
        ...s,
        width: { value_mm: s.width.value_mm, provenance: provenance('site_verified', 1_000) },
      })),
    };
    const plan = PlanDetail.parse((await create(claimed).expect(201)).body);
    expect(plan.scene.stairs[0]!.width.provenance.source).toBe('sensor');
  });

  it('22. a dangling stair or void level fails the contract with 400 (DS-015)', async () => {
    const scene = withStair();
    const bad = { ...scene, voids: scene.voids.map((v) => ({ ...v, level_id: 'l1' })) };
    expect((await create(bad)).status).toBe(400);
    const gone = { ...scene, stairs: scene.stairs.map((s) => ({ ...s, to_level_id: 'l9' })) };
    expect((await create(gone)).status).toBe(400);
  });

  it('23. saves a polygon site with your numbers; PL-SITE-01 when a wall crosses the setback (DS-018)', async () => {
    const site = {
      ...makeSite(
        [
          { x_mm: 0, y_mm: 0 },
          { x_mm: 12_000, y_mm: 0 },
          { x_mm: 12_000, y_mm: 6_000 },
          { x_mm: 6_000, y_mm: 6_000 },
          { x_mm: 6_000, y_mm: 12_000 },
          { x_mm: 0, y_mm: 12_000 },
        ],
        'user',
      ),
      road_edges: [{ edge_index: 0, road_width_mm: planLength(9_000, 'user') }],
      rule_set: {
        kind: 'custom' as const,
        setbacks_mm: { front: 3_000, rear: 1_000, side: 1_000 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: null,
      },
    };
    // The room starts 1 m from the road edge, inside the 3 m front setback.
    const scene = applyPlanCommand(
      applyPlanCommand(createBlankPlan('Site'), { type: 'set_site', site }),
      {
        type: 'add_rect_room',
        x_mm: 1_500,
        y_mm: 1_000,
        w_mm: 3_000,
        h_mm: 3_000,
        name: 'Living',
        room_type: 'living',
      },
    );
    const plan = PlanDetail.parse((await create(scene).expect(201)).body);
    expect(plan.scene.site?.plot).toHaveLength(6);
    const f = plan.findings.find((x) => x.rule_id === 'PL-SITE-01');
    expect(f?.message).toMatch(/Screening only: confirm with your local authority\.$/);
    expect(plan.findings.some((x) => x.rule_id === 'PL-GEO-05')).toBe(false);
    // The server works the checks out itself: moving the room inside clears the finding.
    const inside = applyPlanCommand(scene, {
      type: 'move_elements',
      node_ids: scene.nodes.map((n) => n.id),
      dx_mm: 0,
      dy_mm: 2_500,
    });
    const saved = PlanDetail.parse(
      (
        await request(server())
          .put(`${BASE}/${plan.id}`)
          .set(bearer(ho.token))
          .send({ base_version: 1, scene: inside })
          .expect(200)
      ).body,
    );
    expect(saved.findings.some((x) => x.rule_id === 'PL-SITE-01')).toBe(false);
  });

  it('24. a dangling road edge or a crossing plot outline fails the contract with 400 (DS-018)', async () => {
    const site = rectSite(9_000, 12_000, 'user');
    const dangling = {
      ...createBlankPlan('Bad'),
      site: { ...site, road_edges: [{ edge_index: 4, road_width_mm: planLength(9_000, 'user') }] },
    };
    expect((await create(dangling)).status).toBe(400);
    const crossing = {
      ...createBlankPlan('Bad'),
      site: { ...site, plot: [site.plot[0], site.plot[2], site.plot[1], site.plot[3]] },
    };
    expect((await create(crossing)).status).toBe(400);
  });

  it('25. generating with a site too small for the brief is refused with the smallest change (DS-018)', async () => {
    const site = {
      ...rectSite(9_000, 9_000, 'user'),
      road_edges: [{ edge_index: 0, road_width_mm: planLength(9_000, 'user') }],
      rule_set: {
        kind: 'custom' as const,
        setbacks_mm: { front: 3_000, rear: 2_000, side: 1_500 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: null,
      },
    };
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief: { ...DEFAULT_BRIEF, bedrooms: 4, bathrooms: 3 }, site })
          .expect(200)
      ).body,
    );
    expect(res.variants).toEqual([]);
    expect(res.refused).toMatch(/Remove a bedroom, or choose a plot of at least about [\d,]+ m²/);
  });

  it('26. generator v2 on request: up to three variants with scores and reasons, no AI (DS-019)', async () => {
    const brief = {
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 2,
      plot_width_mm: 11_000,
      plot_depth_mm: 14_000,
    };
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief, engine: 'v2' })
          .expect(200)
      ).body,
    );
    expect(res.refused).toBeNull();
    expect(res.variants.length).toBeGreaterThanOrEqual(1);
    expect(res.variants.length).toBeLessThanOrEqual(3);
    for (const v of res.variants) {
      expect(v.engine).toBe('v2');
      expect(v.score).toBeGreaterThanOrEqual(0);
      expect(v.components).toHaveLength(6);
      expect(v.reasons!.length).toBeGreaterThan(0);
      expect(v.vastu).toBeNull();
      expect(v.scene.origin.variant).toBe(`v2:${v.key}`);
      expect(v.findings.some((f) => f.severity === 'error')).toBe(false);
    }
    // Nothing is stored.
    const list = PlanList.parse((await get(ho.token, BASE).expect(200)).body);
    expect(list.items.every((p) => !p.title.includes('(A)'))).toBe(true);
  });

  it('27. with the setting off and no engine, a test server answers with v2; v1 can be asked for (DS-019, BF-043, BF-046)', async () => {
    await setFlag('features.plan_generator_v2', false);
    h.settings.invalidate();
    const brief = { ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 };
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief })
          .expect(200)
      ).body,
    );
    // BF-046 (D-BF-0463): local and test servers default to v2 with the setting off; staging and
    // production keep v1 until the founder turns the setting on (planEngineDefault unit test).
    const v2 = generateHome(brief, null, { engine: 'v2' });
    if (!v2.ok) throw new Error('fixture');
    expect(res.variants.map((v) => v.scene)).toEqual(v2.options.map((o) => o.scene));
    expect(res.variants.every((v) => v.engine === 'v2')).toBe(true);
    // v1, asked for by name, goes through the same hard check filter (BF-043): here every v1
    // layout has a room under its minimum, so the server answers the engine's CannotFit.
    const asked = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief, engine: 'v1' })
          .expect(200)
      ).body,
    );
    const v1 = generateHome(brief, null, { engine: 'v1' });
    if (v1.ok) {
      expect(asked.variants.map((v) => v.scene)).toEqual(v1.options.map((o) => o.scene));
      expect(asked.variants.every((v) => v.scene.origin.generator?.engine === 'v1')).toBe(true);
    } else {
      if (!('cannot_fit' in v1)) throw new Error('fixture');
      expect(asked.variants).toEqual([]);
      expect(asked.cannot_fit).toEqual(v1.cannot_fit);
      expect(asked.refused).toBe(`${v1.reason} ${v1.suggestion}`.trim());
    }
    expect(asked.variants.every((v) => v.score === undefined && v.engine === undefined)).toBe(true);
  });

  it('28. with the setting on and no engine, v2 answers; v1 can still be asked for (DS-019)', async () => {
    await setFlag('features.plan_generator_v2', true);
    h.settings.invalidate();
    try {
      const brief = { ...DEFAULT_BRIEF };
      const v2 = GeneratePlanResult.parse(
        (
          await request(server())
            .post(`${BASE}/generate`)
            .set(bearer(ho.token))
            .send({ brief })
            .expect(200)
        ).body,
      );
      expect(v2.variants.every((v) => v.engine === 'v2')).toBe(true);
      const v1 = GeneratePlanResult.parse(
        (
          await request(server())
            .post(`${BASE}/generate`)
            .set(bearer(ho.token))
            .send({ brief, engine: 'v1' })
            .expect(200)
        ).body,
      );
      expect(v1.variants.every((v) => v.engine === undefined)).toBe(true);
    } finally {
      await setFlag('features.plan_generator_v2', false);
      h.settings.invalidate();
    }
  });

  it('29. generator v2 refuses a site too small for the brief, and rejects an unknown engine (DS-019)', async () => {
    const site = {
      ...rectSite(9_000, 10_000, 'user'),
      rule_set: {
        kind: 'custom' as const,
        setbacks_mm: { front: 3_000, rear: 2_000, side: 1_500 },
        ground_coverage_pct: null,
        far: null,
        max_height_mm: null,
        max_floors: null,
      },
    };
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief: { ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2 }, site, engine: 'v2' })
          .expect(200)
      ).body,
    );
    expect(res.variants).toEqual([]);
    expect(res.refused).toMatch(/need at least about/);
    const bad = await request(server())
      .post(`${BASE}/generate`)
      .set(bearer(ho.token))
      .send({ brief: DEFAULT_BRIEF, engine: 'v9' });
    expect(bad.status).toBe(400);
  });

  it('30. a G+1 brief returns homes with two levels, a stair and a linked opening (DS-021)', async () => {
    const floor = (bedrooms: number, bathrooms: number, kitchen: 'closed' | 'none') => ({
      bedrooms,
      bathrooms,
      kitchen,
      extras: [],
    });
    const brief = {
      ...DEFAULT_BRIEF,
      home: 'independent_house' as const,
      plot_width_mm: 9_000,
      plot_depth_mm: 15_000,
      bedrooms: 4,
      bathrooms: 4,
      kind: 'g_plus' as const,
      stair: 'internal' as const,
      floors: [floor(2, 2, 'closed'), floor(2, 2, 'closed')],
    };
    // v1 is asked for and the setting is off: two floors still go to the multi-floor path.
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief, engine: 'v1' })
          .expect(200)
      ).body,
    );
    expect(res.refused).toBeNull();
    expect(res.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of res.variants) {
      expect(v.engine).toBe('v2');
      expect(v.scene.levels).toHaveLength(2);
      expect(v.scene.stairs).toHaveLength(1);
      const stair = v.scene.stairs[0]!;
      expect(
        v.scene.voids.filter((x) => x.stair_id === stair.id && x.level_id === stair.to_level_id),
      ).toHaveLength(1);
      expect(v.scene.origin.variant).toBe(`v2-mf:${v.key}`);
      expect(v.findings.some((f) => f.severity === 'error')).toBe(false);
      expect(
        v.findings.some((f) => f.rule_id === 'PL-VOID-01' || f.rule_id === 'PL-STAIR-06'),
      ).toBe(false);
      expect(v.components!.map((c) => c.key)).toContain('wet_stacking');
      expect(v.reasons!.some((r) => r.tone === 'info')).toBe(true);
    }
    // A generated home saves through the existing create route with the server's re-checks.
    const saved = PlanDetail.parse((await create(res.variants[0]!.scene).expect(201)).body);
    expect(saved.findings.some((f) => f.severity === 'error')).toBe(false);
  });

  it('31. a four-floor brief is a 400 from the contract; a duplex with two kitchens too (DS-021)', async () => {
    const floor = { bedrooms: 1, bathrooms: 1, kitchen: 'none' as const, extras: [] };
    const four = {
      ...DEFAULT_BRIEF,
      floors: [{ ...floor, kitchen: 'closed' as const }, floor, floor, floor],
    };
    const bad = await request(server())
      .post(`${BASE}/generate`)
      .set(bearer(ho.token))
      .send({ brief: four });
    expect(bad.status).toBe(400);
    // The error envelope carries field paths and rules only; the wizard says the plain words.
    expect(bad.body.error.details.fields).toContainEqual({ path: 'brief.floors', rule: 'too_big' });
    const duplex = await request(server())
      .post(`${BASE}/generate`)
      .set(bearer(ho.token))
      .send({
        brief: {
          ...DEFAULT_BRIEF,
          kind: 'duplex',
          floors: [
            { ...floor, kitchen: 'closed' },
            { ...floor, kitchen: 'open' },
          ],
        },
      });
    expect(duplex.status).toBe(400);
  });

  it('32. a tight plot is refused with the reason and the smallest change (DS-021)', async () => {
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({
            brief: {
              ...DEFAULT_BRIEF,
              plot_width_mm: 7_000,
              plot_depth_mm: 8_000,
              floors: [
                { bedrooms: 1, bathrooms: 1, kitchen: 'closed', extras: [] },
                { bedrooms: 3, bathrooms: 3, kitchen: 'none', extras: [] },
              ],
            },
          })
          .expect(200)
      ).body,
    );
    expect(res.variants).toEqual([]);
    expect(res.refused).toMatch(
      /^The stair needs about [\d.]+ m² on each floor; .+ Remove a bedroom from the ground floor, or choose a larger plot\.$/,
    );
  });

  it('33. a national-rule plot over 250 m² returns v2 layouts with no coverage finding (BF-042)', async () => {
    // 18 m by 24 m (432 m²): national guidance caps coverage below the buildable area, which
    // BF-040 measured breaking PL-SITE-02 on every layout; the server recomputes the cap itself.
    const site = {
      ...rectSite(18_000, 24_000, 'user'),
      road_edges: [{ edge_index: 0, road_width_mm: planLength(12_000, 'user') }],
      entrance_edge: 0,
      rule_set: nationalRuleSet({ front: 3_000, rear: 1_500, side: 1_000 }),
    };
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({
            brief: { ...DEFAULT_BRIEF, home: 'independent_house', bedrooms: 4, bathrooms: 4 },
            site,
            engine: 'v2',
          })
          .expect(200)
      ).body,
    );
    expect(res.refused).toBeNull();
    expect(res.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of res.variants)
      expect(v.findings.filter((f) => f.rule_id === 'PL-SITE-02')).toEqual([]);
  });

  it('34. every refusal the API can reach carries a cannot_fit with its cause and numbers (BF-043)', async () => {
    const ask = async (body: Record<string, unknown>) =>
      GeneratePlanResult.parse(
        (
          await request(server())
            .post(`${BASE}/generate`)
            .set(bearer(ho.token))
            .send(body)
            .expect(200)
        ).body,
      );
    const cases = regressionCases();
    const pick = (id: string) => cases.find((c) => c.id === id)!;
    const expectCause = async (body: Record<string, unknown>, cause: string) => {
      const res = await ask(body);
      expect(res.variants).toEqual([]);
      expect(res.cannot_fit?.cause, JSON.stringify(res)).toBe(cause);
      expect(Object.values(res.cannot_fit!.numbers).every(Number.isFinite)).toBe(true);
      // Plain words: no rule ids, no severity words.
      expect(res.refused).not.toMatch(/\b(RM|PL)-[A-Z0-9-]+|\berror\b|\bwarning\b/);
      return res;
    };
    // too_small: the rooms need more than the outer size gives.
    const small = await expectCause(
      {
        brief: {
          ...DEFAULT_BRIEF,
          bedrooms: 4,
          bathrooms: 4,
          plot_width_mm: 6_000,
          plot_depth_mm: 7_000,
        },
        engine: 'v2',
      },
      'too_small',
    );
    expect(small.cannot_fit!.numbers.available_mm2).toBe(6_000 * 7_000);
    // rule_cap: national coverage on a 20 x 30 ft plot.
    const cap = pick('impossible-4bhk-20x30');
    await expectCause({ brief: cap.brief, site: cap.site, engine: 'v2' }, 'rule_cap');
    // too_narrow: under 2 m between the side setbacks.
    const narrow = pick('impossible-too-narrow-12ft');
    await expectCause({ brief: narrow.brief, site: narrow.site, engine: 'v2' }, 'too_narrow');
    // Two floors on an L-shaped plot: since EC-014 (D-EC-1401) the engine lays the home out on the
    // largest rectangle inside the buildable area, so this case now refuses with the real reason
    // (the rectangle is too small for the rooms) instead of "this plot shape is not supported".
    const l = pick('irregular-l-g1');
    await expectCause({ brief: l.brief, site: l.site }, 'too_small');
    // stair_no_space: three floors where the stair hall does not fit beside the rooms.
    const stair = pick('floors-30x50-g2-east');
    await expectCause({ brief: stair.brief, site: stair.site }, 'stair_no_space');
    // too_small after the search: every candidate had a room under its minimum.
    const minimum = pick('rooms-2bhk-study');
    const m = await expectCause(
      { brief: minimum.brief, site: minimum.site, engine: 'v2' },
      'too_small',
    );
    expect(m.cannot_fit!.numbers.candidates_removed).toBeGreaterThan(0);
  });

  it('35. every generated scene carries the generator stamp; the server sets it (BF-043)', async () => {
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({
            brief: { ...DEFAULT_BRIEF, plot_width_mm: 11_000, plot_depth_mm: 14_000 },
            engine: 'v2',
          })
          .expect(200)
      ).body,
    );
    expect(res.variants.length).toBeGreaterThan(0);
    for (const v of res.variants) {
      expect(v.scene.origin.generator).toEqual({ engine: 'v2', version: PLAN_GENERATOR_VERSION });
      expect(
        v.findings.some((f) => /^RM-0[124]$/.test(f.rule_id) && f.basis === 'regulation'),
      ).toBe(false);
    }
    // An unknown stamp key from a client is refused by the strict contract.
    const scene = res.variants[0]!.scene;
    const bad = await create({
      ...scene,
      origin: { ...scene.origin, generator: { engine: 'v2', version: '2.1.0', model: 'x' } },
    });
    expect(bad.status).toBe(400);
  });

  it('36. a brief with parking_cars: 1 returns options with a car porch, or a too-narrow refusal (BF-044)', async () => {
    const ask = async (body: Record<string, unknown>) =>
      GeneratePlanResult.parse(
        (
          await request(server())
            .post(`${BASE}/generate`)
            .set(bearer(ho.token))
            .send(body)
            .expect(200)
        ).body,
      );
    const cases = regressionCases();
    const wide = cases.find((c) => c.id === 'parking-1car-40x60-north')!;
    expect(wide.brief.parking_cars).toBe(1);
    const res = await ask({ brief: wide.brief, site: wide.site });
    expect(res.refused).toBeNull();
    expect(res.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of res.variants) {
      const porch = v.scene.rooms.find((r) => r.id === 'parking');
      expect(porch?.name).toBe('Car porch');
      expect(
        v.scene.openings.some(
          (o) => o.kind === 'opening' && o.swing === 'none' && o.width_mm >= 2_750,
        ),
      ).toBe(true);
    }
    // The 15 ft frontage: too narrow, with the numbers worked out on the server.
    const narrow = cases.find((c) => c.id === 'impossible-parking-15ft')!;
    const no = await ask({ brief: narrow.brief, site: narrow.site });
    expect(no.variants).toEqual([]);
    expect(no.cannot_fit?.cause).toBe('too_narrow');
    expect(no.cannot_fit!.numbers.bay_width_mm).toBe(2_750);
    expect(no.refused).toMatch(/A car needs about 9 ft of width at the road side/);
    // Attached bathrooms over the bathrooms are refused by the contract.
    await request(server())
      .post(`${BASE}/generate`)
      .set(bearer(ho.token))
      .send({ brief: { ...DEFAULT_BRIEF, bathrooms: 1, attached_baths: 2 } })
      .expect(400);
  });

  it('37. a brief with Vastu followed returns the Vastu component, summary and plan label (BF-192)', async () => {
    const brief = {
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 2,
      plot_width_mm: 12_000,
      plot_depth_mm: 15_000,
      extras: ['pooja', 'utility'],
      facing: 'east',
      vastu: true,
    };
    const res = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief, engine: 'v2' })
          .expect(200)
      ).body,
    );
    expect(res.refused).toBeNull();
    expect(res.variants.length).toBeGreaterThanOrEqual(1);
    for (const v of res.variants) {
      expect(v.components!.find((c) => c.key === 'vastu')!.weight).toBe(25);
      expect(v.vastu?.mode).toBe('follow');
      expect(v.vastu?.label).toBeTruthy();
      expect(v.vastu_summary).toBeTruthy();
      expect(v.vastu_summary).not.toMatch(/100%|compliant|violation|must/i);
      expect((v.vastu_conflicts ?? []).length).toBeLessThanOrEqual(3);
    }
    // Off: no Vastu component, and the summary says Vastu was not used.
    const off = GeneratePlanResult.parse(
      (
        await request(server())
          .post(`${BASE}/generate`)
          .set(bearer(ho.token))
          .send({ brief: { ...brief, vastu: false }, engine: 'v2' })
          .expect(200)
      ).body,
    );
    for (const v of off.variants) {
      expect(v.components!.some((c) => c.key === 'vastu')).toBe(false);
      expect(v.vastu_summary).toBe('Not evaluated: you chose not to use Vastu.');
    }
  });

  it('14. a stored row that parses as neither version is a 500 that leaks no scene content', async () => {
    const plan = PlanDetail.parse((await create(room()).expect(201)).body);
    // W0.02 (FD-04): stored versions are frozen, so the bad row is written as version 2, made current.
    await h.db.sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      SELECT plan_id, 2, ${JSON.stringify({ schema: 'plan-9', name: 'Secret floor plan of 12B' })}::jsonb,
             findings, errors, warnings, status, created_by
        FROM home_plan_versions WHERE plan_id = ${plan.id} AND version = 1`;
    await h.db.sql`UPDATE home_plans SET current_version = 2 WHERE id = ${plan.id}`;
    const res = await get(ho.token, `${BASE}/${plan.id}`);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('Secret');
    expect(JSON.stringify(res.body)).not.toContain('plan-9');
  });
});
