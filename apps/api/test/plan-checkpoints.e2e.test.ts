import {
  ErrorEnvelope,
  PlanDetail,
  PlanMember,
  PlanVersionList,
  PlanVersionSummary,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W1.08: named checkpoints. Naming writes a new version that copies the saved scene with
 * the label; restoring one writes a new version that names it; nothing older changes.
 */
let h: Harness;
const PREFIX = '97530';
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
let commenter: { token: string; userId: string };
const phoneOf = (seq: number) => `${PREFIX}${String(seq).padStart(5, '0')}`;
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(p).set(bearer(t)),
});
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error;

function scene(): PlanScene {
  let p = createBlankPlan('Locked home');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Pooja',
    room_type: 'pooja',
  });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 3_000,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Living',
    room_type: 'living',
  });
}

async function newPlan(): Promise<PlanDetail> {
  return PlanDetail.parse(
    (await as(owner.token).post('/api/v1/plans', { scene: scene() }).expect(201)).body,
  );
}
async function addMember(planId: string, who: { token: string }, seq: number, role: string) {
  const m = PlanMember.parse(
    (
      await as(owner.token)
        .post(`/api/v1/plans/${planId}/members`, { phone: phoneOf(seq), role })
        .expect(201)
    ).body,
  );
  await as(who.token).post(`/api/v1/plan-invites/${m.id}/accept`).expect(200);
}
const save = (token: string, p: PlanDetail, next: PlanScene, base = p.current_version) =>
  as(token).put(`/api/v1/plans/${p.id}`, { scene: next, base_version: base });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  editor = await make('Ravi Kumar', 'homeowner');
  await h.valkey.flushdb();
  commenter = await make('Meera Shah', 'homeowner');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
});
afterAll(async () => {
  await h?.close();
});

describe('named checkpoints (W1.08)', () => {
  let plan: PlanDetail;

  beforeAll(async () => {
    plan = await newPlan();
    await addMember(plan.id, editor, 1, 'editor');
    await addMember(plan.id, commenter, 2, 'commenter');
  });

  const name = (token: string, label: string, base = plan.current_version) =>
    as(token).post(`/api/v1/plans/${plan.id}/checkpoints`, { base_version: base, label });

  it('AC-01: names the saved state as a new version with the same scene, author "You"', async () => {
    const made = PlanVersionSummary.parse(
      (await name(owner.token, 'Client approved layout').expect(201)).body,
    );
    expect(made).toMatchObject({
      version: plan.current_version + 1,
      kind: 'checkpoint',
      label: 'Client approved layout',
      author: { label: 'You' },
    });
    const [a, b] = await h.db.sql<{ scene: unknown }[]>`
      SELECT scene FROM home_plan_versions WHERE plan_id = ${plan.id} ORDER BY version`;
    expect(b!.scene).toEqual(a!.scene);
    plan = { ...plan, current_version: made.version };
  });

  it('AC-02: a stale base_version is refused and nothing is written', async () => {
    const res = await name(editor.token, 'Stale', plan.current_version - 1).expect(409);
    expect(codeOf(res.body).code).toBe('DESIGN_VERSION_CONFLICT');
  });

  it('AC-03: a name over 80 characters or only spaces is refused', async () => {
    await name(owner.token, 'x'.repeat(81)).expect(400);
    await name(owner.token, '   ').expect(400);
  });

  it('AC-04: a commenter cannot name a point but reads the list', async () => {
    await name(commenter.token, 'Mine').expect(404);
    const list = PlanVersionList.parse(
      (await as(commenter.token).get(`/api/v1/plans/${plan.id}/checkpoints`).expect(200)).body,
    );
    expect(list.items.map((i) => i.label)).toEqual(['Client approved layout']);
  });

  it('AC-05: restoring a checkpoint writes a new version that names it; later ones stay', async () => {
    const checkpoint = plan.current_version;
    const living = plan.scene.rooms.find((r) => r.type === 'living')!;
    const moved = applyPlanCommand(plan.scene, {
      type: 'move_room',
      id: living.id,
      dx_mm: 300,
      dy_mm: 0,
    });
    const v3 = PlanDetail.parse((await save(owner.token, plan, moved).expect(200)).body);
    const before = await h.db.sql<{ version: number; scene: unknown }[]>`
      SELECT version, scene FROM home_plan_versions WHERE plan_id = ${plan.id} ORDER BY version`;
    const restored = PlanDetail.parse(
      (
        await as(owner.token)
          .post(`/api/v1/plans/${plan.id}/versions/${checkpoint}/restore`, {
            base_version: v3.current_version,
          })
          .expect(201)
      ).body,
    );
    const [row] = await h.db.sql<{ note: string; restored_from: number }[]>`
      SELECT note, restored_from FROM home_plan_versions
       WHERE plan_id = ${plan.id} AND version = ${restored.current_version}`;
    expect(row).toEqual({
      note: 'Restored from checkpoint Client approved layout',
      restored_from: checkpoint,
    });
    const after = await h.db.sql<{ version: number; scene: unknown }[]>`
      SELECT version, scene FROM home_plan_versions
       WHERE plan_id = ${plan.id} AND version <= ${v3.current_version} ORDER BY version`;
    expect(after).toEqual(before);
  });

  it('AC-06: the database refuses an edit of a stored label', async () => {
    await expect(
      h.db.sql`UPDATE home_plan_versions SET label = 'Renamed' WHERE plan_id = ${plan.id}`,
    ).rejects.toThrow(/frozen/);
  });

  it('AC-07: at the version limit a point cannot be named (DESIGN_LIMIT_REACHED is 422 here)', async () => {
    const p = await newPlan();
    await h.db.sql`
      UPDATE settings SET value = '{"plans_per_user":20,"versions_per_plan":1}'::jsonb
       WHERE key = 'limits.plans'`;
    const res = await as(owner.token)
      .post(`/api/v1/plans/${p.id}/checkpoints`, { base_version: 1, label: 'Full' })
      .expect(422);
    expect(codeOf(res.body).code).toBe('DESIGN_LIMIT_REACHED');
  });
});
