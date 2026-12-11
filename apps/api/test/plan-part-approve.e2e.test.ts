import { createHash, randomUUID } from 'node:crypto';
import {
  ApplyPartCommandsResult,
  PartSpecProposal,
  PartsView,
  PlanDetail,
  type PlanFurniture,
  PlanScene,
} from '@tatva/contracts';
import {
  applyPartCommand,
  applyPlanCommands,
  compilePart,
  createBlankPlan,
  inspectBoxes,
  partDiff,
  specHash,
} from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * AHS-P02.6: approve and reject of a stored Tatva AI part proposal against the real database.
 * One new version per approve in the same transaction as the run's `reviewed_at` and its `approve`
 * event; 409 on a stale base and on an expired or already reviewed proposal; nothing written to
 * `approvals` (D-AHS-13); 403 for a viewer, 404 for a stranger and with the switch off.
 *
 * The proposal row is written here as AHS-P02.7 part B stores it (`ai_runs.output.part_proposal`),
 * so the approve path is tested without a model call.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };

const server = () => k.server();
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

const STEP1 = {
  overall_width: 1200,
  overall_depth: 600,
  table_height: 450,
  top_thickness: 25,
  leg_section: 50,
  leg_centre_offset: 50,
};
const DRAWER = { drawer_width: 500, drawer_depth: 500, drawer_height: 100, drawer_wall: 12 };

function scene(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Dining flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return PlanScene.parse({ ...p, furniture: [table] });
}

/** A plan at version 2: the table carries the nl-trial step 1 spec. */
async function plan(): Promise<string> {
  const p = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(owner.token))
        .send({ scene: scene() })
        .expect(201)
    ).body,
  );
  await h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                 VALUES (${p.id}, ${viewer.userId}, 'viewer', 'active', ${owner.userId})`;
  await request(server())
    .post(`/api/v1/plans/${p.id}/parts/apply`)
    .set(bearer(owner.token))
    .set('Idempotency-Key', randomUUID())
    .send({
      base_version: 1,
      object_id: 'table_1',
      commands: [
        { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params: STEP1 },
      ],
    })
    .expect(200);
  return p.id;
}

/** A finished `part_model` run holding "add a drawer" on version 2, stored as part B stores it. */
async function proposalRun(
  planId: string,
  userId: string,
  expiresAt = new Date(Date.now() + 30 * 60_000),
): Promise<string> {
  const id = randomUUID();
  const base = applyPartCommand(scene(), {
    type: 'set_part_spec',
    furniture_id: 'table_1',
    family: 'table',
    params: STEP1,
  });
  const spec = applyPartCommand(base, {
    type: 'edit_part_params',
    furniture_id: 'table_1',
    params: DRAWER,
  }).furniture[0]!.part_spec!;
  const proposal = PartSpecProposal.parse({
    proposal_id: id,
    plan_id: planId,
    base_version: 2,
    object_id: 'table_1',
    spec,
    spec_hash: await specHash(spec),
    diff: partDiff(base.furniture[0]!.part_spec, spec),
    missing: [],
    expires_at: expiresAt.toISOString(),
  });
  const output = {
    part_proposal: { kind: 'proposal', proposal, summary: 'Table: adds a drawer.' },
  };
  await h.db.sql`
    INSERT INTO ai_runs (id, user_id, capability, status, provider, model_id, region, prompt_version,
                         input_hash, params, output, attempt, cost_paise, consent_version,
                         data_left_india, created_at, started_at, finished_at)
    VALUES (${id}, ${userId}, 'part_model'::ai_capability, 'done'::ai_run_status, 'fake', 'fake-1',
            'local', 'p1', ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ plan_id: planId, base_version: 2, object_id: 'table_1' })}::jsonb,
            ${JSON.stringify(output)}::jsonb, 1, 0, 'v1', false, now(), now(), now())`;
  return id;
}

const approve = (token: string, planId: string, pid: string, body: object, key = randomUUID()) =>
  request(server())
    .post(`/api/v1/plans/${planId}/parts/proposals/${pid}/approve`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const reject = (token: string, planId: string, pid: string, body: object) =>
  request(server())
    .post(`/api/v1/plans/${planId}/parts/proposals/${pid}/reject`)
    .set(bearer(token))
    .send(body);
const head = async (planId: string) =>
  Number(
    (
      await h.db.sql<
        { v: number }[]
      >`SELECT current_version AS v FROM home_plans WHERE id = ${planId}`
    )[0]!.v,
  );
const run = async (id: string) =>
  (
    await h.db.sql<{ reviewed_at: Date | null; output: Record<string, unknown> }[]>`
      SELECT reviewed_at, output FROM ai_runs WHERE id = ${id}`
  )[0]!;
const events = (id: string) =>
  h.db.sql<{ step: string; outcome: string; detail: Record<string, unknown> }[]>`
    SELECT step, outcome, detail FROM ai_run_events WHERE run_id = ${id} ORDER BY started_at`;
const approvalsCount = async () =>
  Number((await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM approvals`)[0]!.n);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '98136');
  await setSwitch('features.plan_studio', { enabled: true });
  await setSwitch('features.part_model', { enabled: true });
  owner = await k.homeowner('Asha Rao', 'homeowner');
  viewer = await k.homeowner('Kabir Shah', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
});
afterAll(async () => {
  await setSwitch('features.part_model', { enabled: false });
  await h?.close();
});

describe('part proposal approve and reject (AHS-P02.6)', () => {
  it('approves as one new version with reviewed_at and an approve event, never an approvals row; a replay answers the same', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    const before = await approvalsCount();
    const key = randomUUID();
    const res = await approve(owner.token, id, pid, { base_version: 2 }, key);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = ApplyPartCommandsResult.parse(res.body);
    expect(result.version).toBe(3);
    // AHS-P02.8: one validation record per part check method, written in the approve transaction.
    expect(result.validation_record_ids).toHaveLength(4);
    const recs = await h.db.sql<
      {
        method_id: string;
        status: string;
        plan_id: string;
        project_id: string | null;
        layer: number;
      }[]
    >`SELECT method_id, status, plan_id, project_id, layer FROM validation_records
       WHERE id = ANY(${result.validation_record_ids}::uuid[]) ORDER BY method_id`;
    expect(recs.map((r) => r.method_id)).toEqual([
      'part.inspection',
      'part.room_clearance',
      'part.spec_rules',
      'plan.validate',
    ]);
    expect(recs.every((r) => r.plan_id === id && r.project_id === null)).toBe(true);
    // No built preview in this test: the inspection is incomplete, never a pass.
    expect(recs.find((r) => r.method_id === 'part.inspection')!.status).toBe('incomplete');
    expect(result.diff).toContainEqual(
      expect.objectContaining({ part_id: 'drawer', change: 'added' }),
    );
    const again = await approve(owner.token, id, pid, { base_version: 2 }, key);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(res.body);
    expect(await head(id)).toBe(3);

    const r = await run(pid);
    expect(r.reviewed_at).not.toBeNull();
    expect(r.output.part_review).toEqual({ decision: 'approved', version: 3 });
    const ev = await events(pid);
    expect(ev.map((e) => [e.step, e.outcome])).toEqual([['approve', 'ok']]);
    expect(ev[0]!.detail).toMatchObject({
      decision: 'approved',
      approver_user_id: owner.userId,
      new_version: 3,
    });
    expect(ev[0]!.detail.spec_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await approvalsCount()).toBe(before);

    const view = PartsView.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${id}/parts`)
          .set(bearer(owner.token))
          .expect(200)
      ).body,
    );
    expect(view.pieces[0]!.part_spec.parts.map((p) => p.id)).toContain('drawer');

    // A second approve with a fresh key: the proposal was already accepted.
    const twice = await approve(owner.token, id, pid, { base_version: 3 });
    expect(twice.status).toBe(409);
    expect(errorOf(twice.body).code).toBe('PART_PROPOSAL_EXPIRED');
    expect(await head(id)).toBe(3);
  });

  it('409 DESIGN_VERSION_CONFLICT on a stale base, and nothing is written', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    const res = await approve(owner.token, id, pid, { base_version: 1 });
    expect(res.status).toBe(409);
    expect(errorOf(res.body).code).toBe('DESIGN_VERSION_CONFLICT');
    expect(await head(id)).toBe(2);
    expect((await run(pid)).reviewed_at).toBeNull();
    expect(await events(pid)).toEqual([]);
  });

  it('409 PART_PROPOSAL_EXPIRED on an expired proposal, and nothing is written', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId, new Date(Date.now() - 1_000));
    const res = await approve(owner.token, id, pid, { base_version: 2 });
    expect(res.status).toBe(409);
    expect(errorOf(res.body).code).toBe('PART_PROPOSAL_EXPIRED');
    expect(await head(id)).toBe(2);
    expect((await run(pid)).reviewed_at).toBeNull();
    expect(await events(pid)).toEqual([]);
  });

  it('AHS-P02.8: 409 PART_CHECKS_FAILED when the built preview failed a layer 2 check; nothing applied, no record', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    const r = await run(pid);
    const proposal = PartSpecProposal.parse(
      (r.output.part_proposal as { proposal: unknown }).proposal,
    );
    const job = compilePart({ kind: 'spec', spec: proposal.spec }, 'manifold').job!;
    // As the ts-box executor reports it (plain boxes, so the volume rule G-05 is not run).
    const good = inspectBoxes(job.expected, { id: 'ts-box', version: 'test' });
    // The preview of this exact spec was built, and its top has too many faces (G-09).
    const bad = {
      ...good,
      parts: good.parts.map((p) => (p.part_id === 'top' ? { ...p, faces: 30_000 } : p)),
    };
    await h.db.sql`
      INSERT INTO geometry_jobs (plan_id, plan_version, object_id, requested_by, run_id, spec_hash,
                                 executor_id, executor_version, compiler_version, status, limits,
                                 inspection, started_at, finished_at)
      VALUES (${id}, 2, 'table_1', ${owner.userId}, ${pid}, ${proposal.spec_hash}, 'ts-box', 'test',
              'test', 'done', '{}'::jsonb, ${JSON.stringify(bad)}::jsonb, now(), now())`;
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM validation_records WHERE plan_id = ${id}`;
    const res = await approve(owner.token, id, pid, { base_version: 2 });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    const err = errorOf(res.body) as { code: string; details?: Record<string, unknown> };
    expect(err.code).toBe('PART_CHECKS_FAILED');
    expect(err.details).toEqual({ finding_ids: ['G-09:table_1:top'] });
    expect(await head(id)).toBe(2);
    expect((await run(pid)).reviewed_at).toBeNull();
    expect(await events(pid)).toEqual([]);
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM validation_records WHERE plan_id = ${id}`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('a viewer is FORBIDDEN, a stranger NOT_FOUND, another member’s run NOT_FOUND', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    const v = await approve(viewer.token, id, pid, { base_version: 2 });
    expect(v.status).toBe(403);
    const s = await approve(stranger.token, id, pid, { base_version: 2 });
    expect(s.status).toBe(404);
    // A run of another user on this plan is not the owner's to approve.
    const theirs = await proposalRun(id, viewer.userId);
    const o = await approve(owner.token, id, theirs, { base_version: 2 });
    expect(o.status).toBe(404);
    const r = await reject(viewer.token, id, pid, { reason: null });
    expect(r.status).toBe(403);
    expect((await run(pid)).reviewed_at).toBeNull();
  });

  it('rejects with the reason kept on the run (204); a reviewed proposal cannot be approved or rejected again', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    const res = await reject(owner.token, id, pid, { reason: 'Too deep for the room' });
    expect(res.status).toBe(204);
    const r = await run(pid);
    expect(r.reviewed_at).not.toBeNull();
    expect(r.output.part_review).toEqual({ decision: 'rejected', reason: 'Too deep for the room' });
    const ev = await events(pid);
    expect(ev.map((e) => e.step)).toEqual(['approve']);
    expect(ev[0]!.detail).toMatchObject({
      decision: 'rejected',
      approver_user_id: owner.userId,
      new_version: null,
      reason_given: true,
    });
    expect(JSON.stringify(ev[0]!.detail)).not.toContain('Too deep');
    expect((await reject(owner.token, id, pid, { reason: null })).status).toBe(409);
    const a = await approve(owner.token, id, pid, { base_version: 2 });
    expect(a.status).toBe(409);
    expect(errorOf(a.body).code).toBe('PART_PROPOSAL_EXPIRED');
    expect(await head(id)).toBe(2);
  });

  it('refuses a reason longer than 200 characters', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    const res = await reject(owner.token, id, pid, { reason: 'x'.repeat(201) });
    expect(res.status).toBe(400);
  });

  it('404 with the part_model switch off', async () => {
    const id = await plan();
    const pid = await proposalRun(id, owner.userId);
    await setSwitch('features.part_model', { enabled: false });
    try {
      expect((await approve(owner.token, id, pid, { base_version: 2 })).status).toBe(404);
      expect((await reject(owner.token, id, pid, { reason: null })).status).toBe(404);
    } finally {
      await setSwitch('features.part_model', { enabled: true });
    }
    expect((await run(pid)).reviewed_at).toBeNull();
  });
});
