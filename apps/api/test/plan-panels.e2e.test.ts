import { PanelsView, PlanDetail, type PlanPanelDesign, type PlanScene } from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/** Scenario 2 W3.05: wall panels (AC-02, AC-03, AC-04, AC-05, AC-06, stale, switch). */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };

const server = () => k.server();
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

function living(): PlanScene {
  return applyPlanCommands(createBlankPlan('Panel flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Living',
      room_type: 'living',
    },
  ]);
}

/** A design on the wall along y = 0, facing the room. */
function design(s: PlanScene, over: Partial<PlanPanelDesign> = {}): PlanPanelDesign {
  const nodes = new Map(s.nodes.map((n) => [n.id, n]));
  const wall = s.walls.find((w) => nodes.get(w.a)!.y_mm === 0 && nodes.get(w.b)!.y_mm === 0)!;
  const a = nodes.get(wall.a)!;
  const b = nodes.get(wall.b)!;
  const cross = (b.x_mm - a.x_mm) * (1_500 - a.y_mm) - (b.y_mm - a.y_mm) * (2_000 - a.x_mm);
  return {
    id: 'pd1',
    level_id: s.levels[0]!.id,
    wall_id: wall.id,
    side: cross > 0 ? 'left' : 'right',
    family: 'fluted',
    start_mm: 1_000,
    length_mm: 2_000,
    bottom_mm: 0,
    height_mm: 2_400,
    module_mm: 300,
    depth_mm: 18,
    spacing_mm: 0,
    margin_mm: 0,
    fixing: 'batten',
    finish: 'Fixture oak 4021',
    ...over,
  };
}

async function plan(): Promise<{ id: string; scene: PlanScene }> {
  const s = living();
  const p = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(owner.token))
        .send({ scene: s })
        .expect(201)
    ).body,
  );
  await h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                 VALUES (${p.id}, ${viewer.userId}, 'viewer', 'active', ${owner.userId})`;
  return { id: p.id, scene: s };
}
const put = (token: string, planId: string, body: object) =>
  request(server()).put(`/api/v1/plans/${planId}/panels`).set(bearer(token)).send(body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9895');
  await setSwitch('features.plan_studio', { enabled: true });
  await setSwitch('features.plan_panels', { enabled: true });
  owner = await k.homeowner('Asha Rao', 'homeowner');
  viewer = await k.homeowner('Kabir Shah', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
});
afterAll(async () => {
  await setSwitch('features.plan_panels', { enabled: false });
  await h?.close();
});

describe('plan panels (Scenario 2 W3.05)', () => {
  it('saves a design as a new version; the BOQ CSV carries the panel line (AC-05)', async () => {
    const p = await plan();
    const res = await put(owner.token, p.id, { base_version: 1, designs: [design(p.scene)] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const view = PanelsView.parse(res.body);
    expect(view.version).toBe(2);
    expect(view.designs[0]!.area_m2).toBe(4.8);
    const boq = await request(server())
      .get(`/api/v1/plans/${p.id}/boq.csv`)
      .set(bearer(owner.token))
      .expect(200);
    expect(boq.text).toMatch(/Fluted wall panels, 7 pieces/);
  });

  it('AC-02 and AC-03: past the wall end, or overlapping, is PANELS_INVALID naming it', async () => {
    const p = await plan();
    const past = await put(owner.token, p.id, {
      base_version: 1,
      designs: [design(p.scene, { start_mm: 3_000, length_mm: 2_000 })],
    });
    expect(past.status).toBe(422);
    expect(errorOf(past.body).code).toBe('PANELS_INVALID');
    expect(JSON.stringify(past.body)).toMatch(/past the end of its wall/);
    const lap = await put(owner.token, p.id, {
      base_version: 1,
      designs: [design(p.scene), design(p.scene, { id: 'pd2', start_mm: 2_500 })],
    });
    expect(lap.status).toBe(422);
    expect(JSON.stringify(lap.body)).toMatch(/overlap/);
  });

  it('AC-04: a viewer is FORBIDDEN, a stranger gets 404; a stale base version is refused', async () => {
    const p = await plan();
    const body = { base_version: 1, designs: [design(p.scene)] };
    expect(errorOf((await put(viewer.token, p.id, body).expect(403)).body).code).toBe('FORBIDDEN');
    await put(stranger.token, p.id, body).expect(404);
    await put(owner.token, p.id, body).expect(200);
    const stale = await put(owner.token, p.id, body);
    expect(stale.status).toBe(409);
    expect(errorOf(stale.body).code).toBe('DESIGN_VERSION_CONFLICT');
  });

  it('AC-06: a reader downloads the DXF profile in mm with no toolpath entities', async () => {
    const p = await plan();
    await put(owner.token, p.id, { base_version: 1, designs: [design(p.scene)] }).expect(200);
    const dxf = await request(server())
      .get(`/api/v1/plans/${p.id}/panels/pd1/profile.dxf`)
      .set(bearer(viewer.token))
      .expect(200);
    expect(dxf.text).toMatch(/\$INSUNITS\s*\r?\n\s*70\s*\r?\n\s*4/);
    expect(dxf.text).toContain('PANEL-LAYOUT');
    await request(server())
      .get(`/api/v1/plans/${p.id}/panels/nope/profile.dxf`)
      .set(bearer(owner.token))
      .expect(404);
  });

  it('answers 404 while the switch is off', async () => {
    const p = await plan();
    await setSwitch('features.plan_panels', { enabled: false });
    try {
      await request(server())
        .get(`/api/v1/plans/${p.id}/panels`)
        .set(bearer(owner.token))
        .expect(404);
    } finally {
      await setSwitch('features.plan_panels', { enabled: true });
    }
  });
});
