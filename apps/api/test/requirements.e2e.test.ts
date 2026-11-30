import {
  ErrorEnvelope,
  PlanDetail,
  RequirementList,
  RequirementRow,
  wishKey,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, emptyRequirements } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W1.10: the project's requirements with Met, Open and Conflict decided by the plan's
 * checks; a wish is confirmed by a person on the current version; checkable rows cannot be.
 */
let h: Harness;
const PREFIX = '97550';
let owner: { token: string; userId: string };
let commenter: { token: string; userId: string };
const phoneOf = (seq: number) => `${PREFIX}${String(seq).padStart(5, '0')}`;
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
  patch: (p: string, b: object) => request(server()).patch(p).set(bearer(t)).send(b),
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
const save = (token: string, p: PlanDetail, next: PlanScene, base = p.current_version) =>
  as(token).put(`/api/v1/plans/${p.id}`, { scene: next, base_version: base });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  commenter = await make('Meera Shah', 'homeowner');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
});
afterAll(async () => {
  await h?.close();
});

const wish = 'sunny reading corner';

describe('requirement tracking (W1.10)', () => {
  let plan: PlanDetail;
  let projectId: string;
  const path = () => `/api/v1/home-projects/${projectId}/requirements`;

  beforeAll(async () => {
    plan = await newPlan();
    projectId = plan.project_id!;
    await as(owner.token)
      .patch(`/api/v1/home-projects/${projectId}`, {
        requirements: { ...emptyRequirements(), bedrooms: 3, wishes: [wish] },
      })
      .expect(200);
  });

  it('reads one row per requirement, decided by the saved plan (AC-02)', async () => {
    const list = RequirementList.parse((await as(owner.token).get(path()).expect(200)).body);
    expect(list).toMatchObject({ plan_id: plan.id, version: plan.current_version });
    expect(list.rows.find((r) => r.key === 'bedrooms')).toMatchObject({
      status: 'open',
      reason: 'The plan has 0 bedrooms; you asked for 3',
    });
    expect(list.rows.find((r) => r.key === wishKey(wish))).toMatchObject({
      status: 'open',
      reason: 'Tatva cannot check this from the plan',
    });
  });

  it('AC-04, AC-06: the owner confirms the wish; a checkable row cannot be confirmed', async () => {
    const res = await as(owner.token)
      .post(`${path()}/confirmations`, { key: 'bedrooms', version: plan.current_version })
      .expect(400);
    expect(codeOf(res.body).code).toBe('VALIDATION_FAILED');
    const row = RequirementRow.parse(
      (
        await as(owner.token)
          .post(`${path()}/confirmations`, { key: wishKey(wish), version: plan.current_version })
          .expect(201)
      ).body,
    );
    expect(row).toMatchObject({
      status: 'met',
      evidence: { kind: 'person_confirmed', version: plan.current_version, by: 'Asha' },
    });
    // A design save from the editor keeps the confirmation beside it.
    await as(owner.token)
      .patch(`/api/v1/home-projects/${projectId}`, { design: { turns: [], locks: [] } })
      .expect(200);
    const again = RequirementList.parse((await as(owner.token).get(path()).expect(200)).body);
    expect(again.rows.find((r) => r.key === wishKey(wish))!.status).toBe('met');
  });

  it('AC-05: after a later save the confirmation asks to be checked again', async () => {
    const living = plan.scene.rooms.find((r) => r.type === 'living')!;
    const renamed = {
      ...plan.scene,
      rooms: plan.scene.rooms.map((r) => (r.id === living.id ? { ...r, name: 'Hall' } : r)),
    };
    await save(owner.token, plan, renamed).expect(200);
    const list = RequirementList.parse((await as(owner.token).get(path()).expect(200)).body);
    expect(list.rows.find((r) => r.key === wishKey(wish))).toMatchObject({
      status: 'open',
      reason: `Confirmed on version ${plan.current_version}; please check again`,
    });
  });

  it('a stranger gets 404', async () => {
    await as(commenter.token).get(path()).expect(404);
  });
});
