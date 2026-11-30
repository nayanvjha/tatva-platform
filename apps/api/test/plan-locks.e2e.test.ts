import {
  ErrorEnvelope,
  PlanDetail,
  PlanLockList,
  PlanLockView,
  PlanMember,
  PlanVersionDetailWithLocks,
  type Lock,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, roomZone } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W1.07: plan locks kept by the server. The owner keeps the Pooja room; every client's
 * save and every restore that would undo it is refused (409 PLAN_LOCKED); the editor reads it with
 * the owner as author; only the owner or the lock's author stops a lock; commenters get 404.
 */
let h: Harness;
const PREFIX = '97520';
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
function poojaLock(plan: PlanScene, id = 'lock-1'): Lock {
  const room = plan.rooms.find((r) => r.type === 'pooja')!;
  return {
    id,
    kind: 'room',
    room_id: room.id,
    room_type: room.type,
    zone: roomZone(plan, room.id),
    level_id: room.level_id,
    label: 'Keep the Pooja room',
    quote: null,
    created_at: '2026-11-30T06:00:00.000Z',
  };
}
const save = (token: string, p: PlanDetail, next: PlanScene, base = p.current_version) =>
  as(token).put(`/api/v1/plans/${p.id}`, { scene: next, base_version: base });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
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

describe('plan locks (W1.07)', () => {
  let plan: PlanDetail;
  let lock: Lock;

  beforeAll(async () => {
    plan = await newPlan();
    await addMember(plan.id, editor, 1, 'editor');
    await addMember(plan.id, commenter, 2, 'commenter');
    lock = poojaLock(plan.scene);
  });

  it('AC-01: the owner keeps the Pooja room and the editor reads it with the owner as author', async () => {
    const made = PlanLockView.parse(
      (await as(owner.token).post(`/api/v1/plans/${plan.id}/locks`, lock).expect(201)).body,
    );
    expect(made).toMatchObject({ added_by: 'You', can_remove: true });
    const seen = PlanLockList.parse(
      (await as(editor.token).get(`/api/v1/plans/${plan.id}/locks`).expect(200)).body,
    );
    expect(seen.items).toHaveLength(1);
    expect(seen.items[0]).toMatchObject({
      added_by: 'Asha',
      can_remove: false,
      lock: { label: 'Keep the Pooja room' },
    });
    await as(owner.token).post(`/api/v1/plans/${plan.id}/locks`, lock).expect(409);
  });

  it('AC-02: a save that moves the Pooja room by 50 mm is refused and nothing is written', async () => {
    const room = plan.scene.rooms.find((r) => r.type === 'pooja')!;
    const moved = applyPlanCommand(plan.scene, {
      type: 'move_room',
      id: room.id,
      dx_mm: 50,
      dy_mm: 0,
    });
    const res = await save(editor.token, plan, moved).expect(409);
    const err = codeOf(res.body);
    expect(err.code).toBe('PLAN_LOCKED');
    const breaches = (err.details as { breaches: { lock_id: string; message: string }[] }).breaches;
    expect(breaches[0]).toMatchObject({ lock_id: 'lock-1', kind: 'room' });
    expect(breaches[0]!.message).toMatch(/Pooja room/);
    const after = PlanDetail.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
    );
    expect(after.current_version).toBe(plan.current_version);
  });

  it('AC-10: a save that keeps the lock stores the locks in force on the new version', async () => {
    const living = plan.scene.rooms.find((r) => r.type === 'living')!;
    const renamed = {
      ...plan.scene,
      rooms: plan.scene.rooms.map((r) => (r.id === living.id ? { ...r, name: 'Hall' } : r)),
    };
    const saved = PlanDetail.parse((await save(editor.token, plan, renamed).expect(200)).body);
    const v = PlanVersionDetailWithLocks.parse(
      (
        await as(owner.token)
          .get(`/api/v1/plans/${plan.id}/versions/${saved.current_version}`)
          .expect(200)
      ).body,
    );
    expect(v.locks.map((l) => l.id)).toEqual(['lock-1']);
    plan = saved;
  });

  it('AC-03: a restore that would undo an outer_walls lock is refused', async () => {
    const p = await newPlan();
    const living = p.scene.rooms.find((r) => r.type === 'living')!;
    const smaller = applyPlanCommand(p.scene, {
      type: 'move_room',
      id: living.id,
      dx_mm: 600,
      dy_mm: 0,
    });
    const v2 = PlanDetail.parse((await save(owner.token, p, smaller).expect(200)).body);
    await as(owner.token)
      .post(`/api/v1/plans/${p.id}/locks`, {
        id: 'lock-walls',
        kind: 'outer_walls',
        label: 'Keep the outside walls',
        quote: null,
        created_at: '2026-11-30T06:00:00.000Z',
      })
      .expect(201);
    const res = await as(owner.token)
      .post(`/api/v1/plans/${p.id}/versions/1/restore`, { base_version: v2.current_version })
      .expect(409);
    expect(codeOf(res.body).code).toBe('PLAN_LOCKED');
    const [row] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM home_plan_versions WHERE plan_id = ${p.id}`;
    expect(row!.n).toBe(2);
  });

  it('AC-04, AC-05, AC-06: who may stop a lock; a commenter cannot add one', async () => {
    const res = await as(editor.token).del(`/api/v1/plans/${plan.id}/locks/lock-1`).expect(403);
    expect(codeOf(res.body).code).toBe('PLAN_LOCK_NOT_ALLOWED');
    const mine = poojaLock(plan.scene, 'lock-editor');
    await as(editor.token)
      .post(`/api/v1/plans/${plan.id}/locks`, {
        ...mine,
        kind: 'room_size',
        label: 'Keep the Pooja room size',
      })
      .expect(201);
    await as(editor.token).del(`/api/v1/plans/${plan.id}/locks/lock-editor`).expect(204);
    const [gone] = await h.db.sql<{ removed_by: string }[]>`
      SELECT removed_by FROM plan_locks WHERE plan_id = ${plan.id} AND lock_id = 'lock-editor'`;
    expect(gone!.removed_by).toBe(editor.userId);
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
       WHERE action = 'plan.lock_removed' AND entity_id = ${plan.id}`;
    expect(audit!.n).toBe(1);
    await as(commenter.token)
      .post(`/api/v1/plans/${plan.id}/locks`, poojaLock(plan.scene, 'lock-c'))
      .expect(404);
    const still = PlanLockList.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}/locks`).expect(200)).body,
    );
    expect(still.items.map((i) => i.lock.id)).toEqual(['lock-1']);
  });

  it('AC-08: a 21st lock is refused with too_many_locks (VALIDATION_FAILED is 400 here)', async () => {
    const p = await newPlan();
    for (let i = 0; i < 20; i++)
      await as(owner.token)
        .post(`/api/v1/plans/${p.id}/locks`, {
          ...poojaLock(p.scene, `lock-${i}`),
          kind: i % 2 ? 'room' : 'room_size',
        })
        .expect(201);
    const res = await as(owner.token)
      .post(`/api/v1/plans/${p.id}/locks`, poojaLock(p.scene, 'lock-21'))
      .expect(400);
    expect(codeOf(res.body).details).toMatchObject({ reason: 'too_many_locks' });
  });
});
