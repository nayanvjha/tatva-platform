import {
  ErrorEnvelope,
  PlanDetail,
  PlanMember,
  DrawingIssue,
  DrawingIssueList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W1.09: drawing issues. The owner issues a saved version as the next revision letter
 * (A, B, ... without I and O); "For construction" needs a professional review; editors get 404;
 * the API never edits an issue row.
 */
let h: Harness;
const PREFIX = '97540';
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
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

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  editor = await make('Ravi Kumar', 'homeowner');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
});
afterAll(async () => {
  await h?.close();
});

const schedules = { doors: true, windows: true, furniture: false, materials: false };

describe('drawing issues (W1.09)', () => {
  let plan: PlanDetail;

  beforeAll(async () => {
    plan = await newPlan();
    await addMember(plan.id, editor, 1, 'editor');
  });

  const issue = (token: string, body: object) =>
    as(token).post(`/api/v1/plans/${plan.id}/issues`, { paper: 'A3', schedules, ...body });

  it('AC-01: the first issue is revision A of the current version, queued for its drawing', async () => {
    const made = DrawingIssue.parse(
      (await issue(owner.token, { purpose: 'client_approval', note: 'First look' }).expect(201))
        .body,
    );
    expect(made).toMatchObject({
      revision: 'A',
      version: plan.current_version,
      purpose: 'client_approval',
      issued_by: 'You',
      approval: 'none',
      superseded_by: null,
    });
    expect(['queued', 'preparing']).toContain(made.render_status);
  });

  it('AC-02: the ninth issue is J (I is skipped); older ones say what replaced them', async () => {
    for (let i = 0; i < 8; i++) await issue(owner.token, { purpose: 'information' }).expect(201);
    const list = DrawingIssueList.parse(
      (await as(editor.token).get(`/api/v1/plans/${plan.id}/issues`).expect(200)).body,
    );
    expect(list.items.map((i) => i.revision)).toEqual([
      'J',
      'H',
      'G',
      'F',
      'E',
      'D',
      'C',
      'B',
      'A',
    ]);
    expect(list.items.find((i) => i.revision === 'H')!.superseded_by).toBe('J');
  });

  it('AC-05: a version that does not exist uses no letter', async () => {
    const res = await issue(owner.token, { purpose: 'information', version: 99 }).expect(409);
    expect(codeOf(res.body).code).toBe('PLAN_VERSION_NOT_FOUND');
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM drawing_issues WHERE plan_id = ${plan.id}`;
    expect(n!.n).toBe(9);
  });

  it('AC-06: "For construction" needs a professional review', async () => {
    const res = await issue(owner.token, { purpose: 'construction' }).expect(422);
    expect(codeOf(res.body).code).toBe('ISSUE_PURPOSE_NOT_ALLOWED');
  });

  it('AC-07: an editor cannot issue', async () => {
    await issue(editor.token, { purpose: 'information' }).expect(404);
  });

  it('AC-08 and AC-10: the API role cannot edit an issue; only a failed one is made again', async () => {
    const [row] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM drawing_issues WHERE plan_id = ${plan.id} AND revision = 'A'`;
    await expect(
      h.db.sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE tatva_app`;
        await tx`UPDATE drawing_issues SET purpose = 'construction' WHERE id = ${row!.id}`;
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      h.db.sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE tatva_app`;
        await tx`DELETE FROM drawing_issues WHERE id = ${row!.id}`;
      }),
    ).rejects.toThrow(/permission denied/);
    const res = await as(owner.token)
      .post(`/api/v1/plans/${plan.id}/issues/${row!.id}/retry`)
      .expect(409);
    expect(codeOf(res.body).code).toBe('ISSUE_NOT_FAILED');
  });
});
