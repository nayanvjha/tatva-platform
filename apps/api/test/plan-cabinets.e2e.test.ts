import {
  CabinetsView,
  FillCabinetResult,
  PlanDetail,
  PlanExport,
  type PlanCabinetRun,
  type PlanScene,
} from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommands,
  createBlankPlan,
  kitchenLayoutCandidates,
  runsFromCandidate,
  splitSections,
} from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Scenario 2 W3.03: modular kitchen cabinets against the real database (AC-01, AC-02, AC-04,
 * AC-05, AC-06, AC-08 and the switch). The runs are made by the same pure package the web uses.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };

const server = () => k.server();
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

function kitchen(): PlanScene {
  return applyPlanCommands(createBlankPlan('Kitchen flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 3_600,
      h_mm: 2_400,
      name: 'Kitchen',
      room_type: 'kitchen',
    },
  ]);
}

function lShapedRuns(s: PlanScene): PlanCabinetRun[] {
  const an = analysePlan(s);
  const l = kitchenLayoutCandidates(s, an, s.rooms[0]!.id).candidates.find(
    (c) => c.kind === 'l_shape' && c.fits,
  )!;
  return runsFromCandidate(l, an, s.levels[0]!.id, 'k').runs;
}

async function plan(): Promise<{ id: string; scene: PlanScene }> {
  const s = kitchen();
  const p = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(owner.token))
        .send({ scene: s })
        .expect(201)
    ).body,
  );
  for (const [who, role] of [
    [editor, 'editor'],
    [viewer, 'viewer'],
  ] as const)
    await h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                   VALUES (${p.id}, ${who.userId}, ${role}, 'active', ${owner.userId})`;
  return { id: p.id, scene: s };
}
const put = (token: string, planId: string, body: object) =>
  request(server()).put(`/api/v1/plans/${planId}/cabinets`).set(bearer(token)).send(body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9894');
  await setSwitch('features.plan_studio', { enabled: true });
  await setSwitch('features.plan_modules', { enabled: true });
  await setSwitch('features.plan_sheets', { enabled: true });
  owner = await k.homeowner('Asha Rao', 'homeowner');
  editor = await k.homeowner('Meera Iyer', 'homeowner');
  viewer = await k.homeowner('Kabir Shah', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
});
afterAll(async () => {
  await setSwitch('features.plan_modules', { enabled: false });
  await h?.close();
});

describe('plan cabinets (Scenario 2 W3.03)', () => {
  it('AC-01: an L-shaped fill saves a new version with cabinet_runs, every run closed and checked', async () => {
    const p = await plan();
    const runs = lShapedRuns(p.scene);
    expect(runs.length).toBeGreaterThan(0);
    const res = await put(owner.token, p.id, { base_version: 1, runs });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const view = CabinetsView.parse(res.body);
    expect(view.version).toBe(2);
    expect(view.runs.every((r) => r.closed && r.state === 'checked')).toBe(true);
    const [v] = await h.db.sql<{ n: number }[]>`
      SELECT jsonb_array_length(scene->'cabinet_runs') AS n FROM home_plan_versions
       WHERE plan_id = ${p.id} AND version = 2`;
    expect(Number(v!.n)).toBe(runs.length);
    // The viewer reads the same schedule.
    const read = CabinetsView.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${p.id}/cabinets`)
          .set(bearer(viewer.token))
          .expect(200)
      ).body,
    );
    expect(read.schedule.length).toBe(view.schedule.length);
  });

  it('AC-02: fill on a run shorter than the smallest module says so and saves nothing', async () => {
    const p = await plan();
    const run = { ...lShapedRuns(p.scene)[0]!, length_mm: 120, modules: [] };
    const res = await request(server())
      .post(`/api/v1/plans/${p.id}/cabinets/fill`)
      .set(bearer(owner.token))
      .send({ run })
      .expect(200);
    const out = FillCabinetResult.parse(res.body);
    expect(out.closed).toBe(false);
    expect(out.run.modules).toEqual([]);
    expect(out.findings.map((f) => f.message)).toContain('This run is too short for a module.');
    const [head] = await h.db.sql<{ v: number }[]>`
      SELECT current_version AS v FROM home_plans WHERE id = ${p.id}`;
    expect(head!.v).toBe(1);
  });

  it('AC-04: a viewer PUT is FORBIDDEN, a stranger gets 404', async () => {
    const p = await plan();
    const runs = lShapedRuns(p.scene);
    const res = await put(viewer.token, p.id, { base_version: 1, runs }).expect(403);
    expect(errorOf(res.body).code).toBe('FORBIDDEN');
    await put(stranger.token, p.id, { base_version: 1, runs }).expect(404);
    await request(server())
      .get(`/api/v1/plans/${p.id}/cabinets`)
      .set(bearer(stranger.token))
      .expect(404);
    const sched = await request(server())
      .post(`/api/v1/plans/${p.id}/exports/cabinet-schedule`)
      .set(bearer(viewer.token))
      .send({});
    expect(sched.status).toBe(403);
  });

  it('AC-05: the second editor with an old base version gets the stale code; the first save stands', async () => {
    const p = await plan();
    const runs = lShapedRuns(p.scene);
    await put(owner.token, p.id, { base_version: 1, runs }).expect(200);
    const res = await put(editor.token, p.id, { base_version: 1, runs: runs.slice(0, 1) });
    expect(res.status).toBe(409);
    expect(errorOf(res.body).code).toBe('DESIGN_VERSION_CONFLICT');
    const view = CabinetsView.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${p.id}/cabinets`)
          .set(bearer(owner.token))
          .expect(200)
      ).body,
    );
    expect(view.runs).toHaveLength(runs.length);
  });

  it('AC-06: a run whose wall was deleted reads as an orphan finding, not removed', async () => {
    const p = await plan();
    const runs = lShapedRuns(p.scene);
    await put(owner.token, p.id, { base_version: 1, runs }).expect(200);
    const gone = runs[0]!.wall_id;
    // Delete the wall through the plan store save (the editor path).
    const scene = { ...p.scene, cabinet_runs: runs };
    const without = {
      ...scene,
      walls: scene.walls.filter((w) => w.id !== gone),
      openings: scene.openings.filter((o) => o.wall_id !== gone),
    };
    const saved = await request(server())
      .put(`/api/v1/plans/${p.id}`)
      .set(bearer(owner.token))
      .send({ base_version: 2, scene: without });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const view = CabinetsView.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${p.id}/cabinets`)
          .set(bearer(owner.token))
          .expect(200)
      ).body,
    );
    expect(view.runs).toHaveLength(runs.length);
    const orphan = view.runs.filter((r) => r.orphan);
    expect(orphan.length).toBeGreaterThan(0);
    expect(view.findings.filter((f) => f.rule_id === 'CAB-01').length).toBe(orphan.length);
  });

  it('AC-08: the cut list and hardware CSV download for a reader, with every column and no machine code', async () => {
    const p = await plan();
    await put(owner.token, p.id, { base_version: 1, runs: lShapedRuns(p.scene) }).expect(200);
    const cut = await request(server())
      .get(`/api/v1/plans/${p.id}/cabinets/cut-list.csv`)
      .set(bearer(viewer.token))
      .expect(200);
    expect(cut.headers['content-type']).toMatch(/text\/csv/);
    const lines = cut.text.trim().split('\r\n');
    expect(lines[0]).toBe(
      'run,module,part,material,thickness_mm,length_mm,width_mm,quantity,grain,edge_l1,edge_l2,edge_w1,edge_w2',
    );
    expect(lines.length).toBeGreaterThan(10);
    expect(cut.text).not.toMatch(/\bG0?[0-3]\b/);
    const hw = await request(server())
      .get(`/api/v1/plans/${p.id}/cabinets/hardware.csv`)
      .set(bearer(owner.token))
      .expect(200);
    expect(hw.text.split('\r\n')[0]).toBe('item,description,quantity,maker_sku');
  });

  it('the schedule PDF is queued for an editor as a cabinet_schedule export', async () => {
    const p = await plan();
    await put(owner.token, p.id, { base_version: 1, runs: lShapedRuns(p.scene) }).expect(200);
    const res = await request(server())
      .post(`/api/v1/plans/${p.id}/exports/cabinet-schedule`)
      .set(bearer(editor.token))
      .send({});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const e = PlanExport.parse(res.body);
    expect(e.kind).toBe('cabinet_schedule');
    expect(e.file_name).toBe('Kitchen flat, cabinet schedule v2.pdf');
  });

  it('W3.04: a wardrobe run saves beside the kitchen and has its own cut list', async () => {
    const p = await plan();
    const kitchenRuns = lShapedRuns(p.scene);
    const wall = kitchenRuns[0]!;
    const wardrobe = splitSections({
      ...wall,
      id: 'wr-1',
      tier: 'base',
      modules: [],
      family: 'wardrobe',
      shutter: 'sliding',
      length_mm: 1_800,
    }).run;
    const res = await put(owner.token, p.id, { base_version: 1, runs: [...kitchenRuns, wardrobe] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cut = await request(server())
      .get(`/api/v1/plans/${p.id}/cabinets/cut-list.csv?family=wardrobe`)
      .set(bearer(owner.token))
      .expect(200);
    const rows = cut.text.trim().split('\r\n').slice(1);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.startsWith('wr-1,'))).toBe(true);
    // A wardrobe section in a kitchen run is refused.
    const bad = await put(owner.token, p.id, {
      base_version: 2,
      runs: [{ ...kitchenRuns[0]!, modules: [{ id: 'x1', kind: 'wardrobe', width_mm: 600 }] }],
    });
    expect(bad.status).toBe(422);
    expect(errorOf(bad.body).code).toBe('MODULES_INVALID');
  });

  it('every cabinet route answers 404 while the switch is off', async () => {
    const p = await plan();
    await setSwitch('features.plan_modules', { enabled: false });
    try {
      await request(server())
        .get(`/api/v1/plans/${p.id}/cabinets`)
        .set(bearer(owner.token))
        .expect(404);
      await put(owner.token, p.id, { base_version: 1, runs: [] }).expect(404);
    } finally {
      await setSwitch('features.plan_modules', { enabled: true });
    }
  });
});
