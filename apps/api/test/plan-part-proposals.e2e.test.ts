import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  PartProposalResult,
  PlanDetail,
  type PlanFurniture,
  PlanScene,
} from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * AHS-P02.7 part B: `POST /plans/:id/parts/proposals` and `GET .../proposals/:pid` against the real
 * database and seeds, with the fake adapter on seed 120's local route. 404 with `features.part_model`
 * off; `AI_DISABLED` and no run with `ai.capabilities.part_model` off (acceptance 3); a proposal
 * stored in the run's output (the proposal id is the run id) and never applied; idempotent replay;
 * 403 for a viewer, 404 for a stranger, 409 on an old base; the read is the caller's own run only.
 * AHS-P02.7: a stored proposal queues its geometry preview (the cases are in
 * `plan-geometry.e2e.test.ts`).
 */
let h: Harness;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
let seededCaps: Record<string, boolean>;

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const runs = async () =>
  (
    await h.db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_runs WHERE capability = 'part_model'`
  )[0]!.n;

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
  return p.id;
}

const MESSAGE = 'Make it a coffee table, 1200 mm wide, 600 mm deep and 450 mm high';
const propose = (
  token: string,
  planId: string,
  body: object = { base_version: 1, object_id: 'table_1', message: MESSAGE },
  key: string = randomUUID(),
) =>
  request(server())
    .post(`/api/v1/plans/${planId}/parts/proposals`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const read = (token: string, planId: string, pid: string) =>
  request(server()).get(`/api/v1/plans/${planId}/parts/proposals/${pid}`).set(bearer(token));

async function consent(token: string) {
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing' AND language = 'en' AND effective_at <= now()
     ORDER BY effective_at DESC LIMIT 1`;
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const member = memberFactory(h, '9813');
  owner = await member('Asha Rao', 'homeowner');
  viewer = await member('Kabir Shah', 'homeowner');
  stranger = await member('Ravi Kumar', 'homeowner');
  const [caps] = await h.db.sql<{ value: Record<string, boolean> }[]>`
    SELECT value FROM settings WHERE key = 'ai.capabilities'`;
  seededCaps = caps!.value;
  // The AI notice is accepted only while `features.ai` is on (MB-8, D-MB8-04).
  await setting('features.ai', { enabled: true });
  await consent(owner.token);
});

afterAll(async () => {
  await setting('features.part_model', { enabled: false });
  await setting('features.ai', { enabled: false });
  await setting('ai.capabilities', seededCaps);
  await h?.close();
});

beforeEach(async () => {
  await setting('features.plan_studio', { enabled: true });
  await setting('features.part_model', { enabled: true });
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', { ...seededCaps, part_model: true });
});

describe('POST /plans/:id/parts/proposals (AHS-P02.7 part B)', () => {
  it('seeds part_model off on the fake route; off answers AI_DISABLED with no run', async () => {
    expect(seededCaps.part_model).toBe(false);
    await setting('ai.capabilities', seededCaps);
    const id = await plan();
    const before = await runs();
    const res = await propose(owner.token, id);
    expect(res.status, JSON.stringify(res.body)).toBe(503);
    expect(code(res.body)).toBe('AI_DISABLED');
    expect(await runs()).toBe(before);
  });

  it('answers 404 while features.part_model is off, for both routes', async () => {
    const id = await plan();
    await setting('features.part_model', { enabled: false });
    expect((await propose(owner.token, id)).status).toBe(404);
    expect((await read(owner.token, id, randomUUID())).status).toBe(404);
  });

  it('stores a proposal in the run, applies nothing, and replays the same key', async () => {
    const id = await plan();
    const key = randomUUID();
    const res = await propose(owner.token, id, undefined, key);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = PartProposalResult.parse(res.body);
    expect(r.kind).toBe('proposal');
    if (r.kind !== 'proposal') return;
    expect(r.proposal).toMatchObject({ plan_id: id, base_version: 1, object_id: 'table_1' });
    expect(r.proposal.spec.params).toMatchObject({
      overall_width: 1200,
      overall_depth: 600,
      table_height: 450,
    });
    const [run] = await h.db.sql<
      { status: string; output: Record<string, unknown>; params: Record<string, unknown> }[]
    >`SELECT status::text AS status, output, params FROM ai_runs WHERE id = ${r.proposal.proposal_id}`;
    expect(run!.status).toBe('done');
    expect(run!.params).toMatchObject({ plan_id: id, base_version: 1, object_id: 'table_1' });
    expect(run!.output.part_proposal).toEqual(r);
    // Nothing applied: still version 1 with no part spec.
    const [p] = await h.db.sql<
      { v: number }[]
    >`SELECT current_version AS v FROM home_plans WHERE id = ${id}`;
    expect(Number(p!.v)).toBe(1);
    // The same key answers the same, without a second run.
    const n = await runs();
    const again = await propose(owner.token, id, undefined, key);
    expect(again.status).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(res.body);
    expect(await runs()).toBe(n);
    // AHS-P02.7: the stored proposal asked for its preview once (the replay queued nothing), built
    // from the proposal's spec through the geometry job, never from the plan.
    const previews = await h.db.sql<{ run_id: string; spec_hash: string; plan_version: number }[]>`
      SELECT run_id, spec_hash, plan_version FROM geometry_jobs WHERE plan_id = ${id}`;
    expect(previews).toEqual([
      { run_id: r.proposal.proposal_id, spec_hash: r.proposal.spec_hash, plan_version: 1 },
    ]);
    // The read answers the stored proposal to its owner only.
    const got = await read(owner.token, id, r.proposal.proposal_id);
    expect(got.status).toBe(200);
    expect(got.body).toEqual(res.body);
    expect((await read(viewer.token, id, r.proposal.proposal_id)).status).toBe(404);
    expect((await read(stranger.token, id, r.proposal.proposal_id)).status).toBe(404);
  });

  it('a placement request is a route, and a message with no length is a question', async () => {
    const id = await plan();
    const place = await propose(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      message: 'Place the table with 900 mm walking clearance',
    });
    expect(place.status).toBe(201);
    expect(PartProposalResult.parse(place.body)).toMatchObject({
      kind: 'route',
      route: 'placement',
    });
    const ask = await propose(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      message: 'Make it nicer',
    });
    expect(PartProposalResult.parse(ask.body)).toMatchObject({ kind: 'question' });
  });

  it('refuses a viewer (403), a stranger (404), an old base (409), an unknown piece (404) and a missing key', async () => {
    const id = await plan();
    expect((await propose(viewer.token, id)).status).toBe(403);
    expect((await propose(stranger.token, id)).status).toBe(404);
    const stale = await propose(owner.token, id, {
      base_version: 2,
      object_id: 'table_1',
      message: MESSAGE,
    });
    expect(stale.status).toBe(409);
    expect(code(stale.body)).toBe('DESIGN_VERSION_CONFLICT');
    const none = await propose(owner.token, id, {
      base_version: 1,
      object_id: 'sofa_9',
      message: MESSAGE,
    });
    expect(none.status).toBe(404);
    const nokey = await request(server())
      .post(`/api/v1/plans/${id}/parts/proposals`)
      .set(bearer(owner.token))
      .send({ base_version: 1, object_id: 'table_1', message: MESSAGE });
    expect(nokey.status).toBe(400);
    expect(code(nokey.body)).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const extra = await propose(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      message: MESSAGE,
      parts: [],
    });
    expect(extra.status).toBe(400);
  });
  it('AHS-P02.8: a refused value is repaired at most twice, then answers checks_failed with the findings', async () => {
    const id = await plan();
    const n = await runs();
    // The fake adapter quotes the member's own words on every attempt, so the refused height
    // (above the table family's range) comes back on both repairs.
    const res = await propose(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      message: 'Make it 1500 mm tall',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = PartProposalResult.parse(res.body);
    expect(r).toMatchObject({ kind: 'question', reason: 'checks_failed', repairs: 2 });
    if (r.kind !== 'question') return;
    expect(r.findings?.[0]).toMatchObject({ layer: 1, severity: 'error', object_id: 'table_1' });
    // The first call and two repairs, each its own run; never a third repair.
    expect((await runs()) - n).toBe(3);
    // The answer is stored on the last run; the attempts and the stop are events on the first.
    const [last] = await h.db.sql<{ output: Record<string, unknown> }[]>`
      SELECT output FROM ai_runs WHERE id = ${r.run_id}`;
    expect(last!.output.part_proposal).toEqual(r);
    const ev = await h.db.sql<{ outcome: string; detail: Record<string, unknown> }[]>`
      SELECT e.outcome, e.detail FROM ai_run_events e
        JOIN ai_runs a ON a.id = e.run_id
       WHERE e.step = 'repair' AND a.params->>'plan_id' = ${id}
       ORDER BY e.created_at, e.id`;
    expect(ev.map((e) => e.outcome).sort()).toEqual(['ok', 'ok', 'stopped']);
    expect(ev.find((e) => e.outcome === 'stopped')!.detail).toMatchObject({
      stop: 'cap',
      failure_class: 'spec',
      attempt: 2,
    });
    // Nothing applied.
    const [p] = await h.db.sql<
      { v: number }[]
    >`SELECT current_version AS v FROM home_plans WHERE id = ${id}`;
    expect(Number(p!.v)).toBe(1);
  });
});
