import { randomUUID } from 'node:crypto';
import { ErrorEnvelope, SpatialPlanResult, toMillimetres } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * AI3-11: `POST /workspace/spatial-plans` ("Plan a room from its sizes") on the real AppModule. The
 * golden case is Test 5: a 12 x 14 ft bedroom typed in feet, a door on the south wall and a window on
 * the north wall, the brief naming a queen bed, a sliding wardrobe, bedside tables and a jhoola. The
 * room is made from the typed sizes (no photo), the clearances pass (and fail in 8 x 9 ft), the
 * layout words come from the scene, the explanation is the engine's (or the fake adapter's rewording
 * of it), and the concept run carries the layout in its words. No real model is called: the fake
 * adapter answers `spatial_explain`, and the image run is only queued.
 */
let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const post = (token: string | null, body: unknown, key: string | null = randomUUID()) => {
  let r = request(server()).post('/api/v1/workspace/spatial-plans');
  if (token) r = r.set(bearer(token));
  if (key) r = r.set('Idempotency-Key', key);
  return r.send(body as object);
};
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

const ft = (feet: number, inches = 0) => toMillimetres('ft_in', feet, inches);
const GOLDEN = {
  room_type: 'bedroom',
  name: 'Our bedroom',
  dimensions: { width_mm: ft(12), depth_mm: ft(14), ceiling_height_mm: ft(9, 6) },
  entered_unit: 'ft_in',
  openings: [
    { kind: 'door', wall: 'south' },
    { kind: 'window', wall: 'north' },
  ],
  brief: {
    furniture: ['Queen bed', 'Wardrobe with sliding doors', 'Two bedside tables', 'A jhoola swing'],
    style: 'Warm modern',
    materials: ['teak'],
  },
};
const GOLDEN_LAYOUT = [
  'A bedroom, a little deeper than it is wide, seen from the doorway.',
  'The door is on the wall behind the viewer, in the middle.',
  'A window is on the far wall, in the middle.',
  'The bed has its headboard against the right wall, halfway along, with open floor at its foot.',
  'The wardrobe stands against the left wall, halfway along.',
  'The side table stands against the right wall, at the far end.',
];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  const make = memberFactory(h, '98311');
  ho = await make('Meera Iyer', 'homeowner');
  other = await make('Kiran Shah', 'homeowner');
  pro = await make('Prakash Das', 'professional');
  await setting('features.ai', { enabled: true });
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing' AND language = 'en' AND effective_at <= now()
     ORDER BY effective_at DESC LIMIT 1`;
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect((r) => {
      if (r.status >= 300) throw new Error(`consent ${r.status} ${JSON.stringify(r.body)}`);
    });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.db
    .sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
  await setting('features.flags', { overrides: {} });
  for (const f of ['design_studio', 'spatial_plan'])
    await setting(`features.${f}`, { enabled: true });
  await setting('features.image_generate', { enabled: false });
  await setting('ai.capabilities', { image_generate: false, spatial_explain: false });
  await setting('ai.providers', { fake: { enabled: true } });
  await setting('ai.routes', {
    image_generate: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    spatial_explain: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.max_active_runs_per_user', 6);
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.valkey.flushdb();
});

describe('AI3-11 seed 108', () => {
  it('stores the spatial_plan.p1 concept prompt inactive', async () => {
    const rows = await h.db.sql<{ active: boolean }[]>`
      SELECT active FROM ai_prompts WHERE capability = 'image_generate' AND version = 'spatial_plan.p1'`;
    expect(rows).toEqual([{ active: false }]);
  });
});

describe('POST /workspace/spatial-plans', () => {
  it('is 404 while the flag is off and makes no room', async () => {
    await setting('features.spatial_plan', { enabled: false });
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    await post(ho.token, GOLDEN).expect(404);
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('refuses signed out (401), a professional (403), a strict body (400) and sizes out of range (422)', async () => {
    await post(null, GOLDEN).expect(401);
    await post(pro.token, GOLDEN).expect(403);
    expect(err((await post(ho.token, { ...GOLDEN, instruction: 'x' }).expect(400)).body).code).toBe(
      'VALIDATION_FAILED',
    );
    expect((await post(ho.token, { ...GOLDEN, brief: { furniture: [] } }).expect(400)).status).toBe(
      400,
    );
    const r = await post(ho.token, {
      ...GOLDEN,
      dimensions: { ...GOLDEN.dimensions, width_mm: 500 },
    }).expect(422);
    expect(err(r.body).details).toMatchObject({ reason: 'dimensions_out_of_range' });
  });

  it('golden 12 x 14 ft bedroom: room from typed sizes, clearances pass, layout words, engine explanation', async () => {
    const res = SpatialPlanResult.parse((await post(ho.token, GOLDEN).expect(201)).body);
    expect(res).toMatchObject({
      workflow: 'spatial_plan',
      readiness: 'concept_only',
      clearances: 'fine',
      labels: { estimate: true },
      concept: { status: 'not_started', reason: 'not_requested', run: null },
    });
    expect(res.pieces.map((p) => [p.category, p.state])).toEqual([
      ['bed', 'placed'],
      ['wardrobe', 'placed'],
      ['side_table', 'placed'],
      [null, 'not_placed'],
    ]);
    expect(res.lines.map((l) => [l.kind, l.verdict, l.measured_mm])).toEqual([
      ['walkway', 'fine', null],
      ['bed_side', 'fine', 1300],
      ['bed_foot', 'fine', 950],
    ]);
    expect(res.layout).toEqual({ facing: 'north', lines: GOLDEN_LAYOUT });
    expect(res.explanation).toEqual({
      reader: 'rules',
      fallback_reason: 'ai_off',
      items: [
        {
          finding_id: 'line-1',
          text: 'Walkway from the door: reaches every piece, fine (estimate).',
        },
        { finding_id: 'line-2', text: 'Beside the bed: about 1300 mm, fine (estimate).' },
        { finding_id: 'line-3', text: 'At the foot of the bed: about 950 mm, fine (estimate).' },
      ],
    });
    // The room is the member's own room designer project, stored from the typed sizes, no photo.
    const [row] = await h.db.sql<
      { owner_user_id: string; source_workspace_project_id: string | null; scene: unknown }[]
    >`
      SELECT p.owner_user_id, p.source_workspace_project_id, v.scene
        FROM design_projects p JOIN design_versions v ON v.project_id = p.id AND v.version = 1
       WHERE p.id = ${res.design_project_id}`;
    expect(row!.owner_user_id).toBe(ho.userId);
    expect(row!.source_workspace_project_id).toBeNull();
    const scene = json<{
      origin: unknown;
      room: { width: { value_mm: number; source: string } };
    }>(row!.scene);
    expect(scene.origin).toEqual({ kind: 'blank', idea_id: null, strategy: 'typed_sizes' });
    expect(scene.room.width).toMatchObject({ value_mm: 3658, source: 'typed_by_user' });
    // No Tatva AI run was made (nothing to explain with, no concept asked for).
    const [runs] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId}
         AND capability IN ('spatial_explain', 'image_generate') AND created_at > now() - interval '1 minute'`;
    expect(runs!.n).toBe(0);
  });

  it('8 x 9 ft: the same brief fails its clearances and lists the wardrobe as not placed', async () => {
    const res = SpatialPlanResult.parse(
      (
        await post(ho.token, {
          ...GOLDEN,
          dimensions: { width_mm: ft(8), depth_mm: ft(9), ceiling_height_mm: ft(9, 6) },
          openings: [{ kind: 'door', wall: 'south' }],
        }).expect(201)
      ).body,
    );
    expect(res.clearances).toBe('tight');
    expect(res.lines.every((l) => l.verdict === 'tight')).toBe(true);
    expect(res.pieces.find((p) => p.category === 'wardrobe')?.state).toBe('not_placed');
    expect(res.explanation.items[0]!.text).toBe(
      'Walkway from the door: does not reach the bed, tight (estimate).',
    );
  });

  it('rewords through spatial_explain (fake adapter) when it may run, numbers from the engine only', async () => {
    await setting('ai.capabilities', { image_generate: false, spatial_explain: true });
    const res = SpatialPlanResult.parse((await post(ho.token, GOLDEN).expect(201)).body);
    expect(res.explanation.reader).toBe('model');
    expect(res.explanation.fallback_reason).toBeNull();
    expect(res.explanation.items.map((i) => i.finding_id)).toEqual(['line-1', 'line-2', 'line-3']);
    const [run] = await h.db.sql<{ id: string; params: unknown }[]>`
      SELECT id, params FROM ai_runs WHERE user_id = ${ho.userId} AND capability = 'spatial_explain'
       ORDER BY created_at DESC LIMIT 1`;
    expect(json<Record<string, unknown>>(run!.params)).toMatchObject({
      workflow: 'spatial_plan',
      design_project_id: res.design_project_id,
      finding_ids: ['line-1', 'line-2', 'line-3'],
    });
    // The workflow's steps are written on the run it made.
    const steps = await h.db.sql<{ step: string; outcome: string }[]>`
      SELECT step, outcome FROM ai_run_events WHERE run_id = ${run!.id} AND step LIKE 'spatial_plan.%'
       ORDER BY started_at, step`;
    expect(steps.map((s) => s.step).sort()).toEqual([
      'spatial_plan.concept',
      'spatial_plan.explain',
      'spatial_plan.requirements',
      'spatial_plan.scene',
    ]);
    expect(steps.find((s) => s.step === 'spatial_plan.requirements')?.outcome).toBe('omitted');
    expect(steps.find((s) => s.step === 'spatial_plan.concept')?.outcome).toBe('omitted');
  });

  it('a concept asked for while image_generate is off answers why and keeps the plan', async () => {
    const res = SpatialPlanResult.parse(
      (await post(ho.token, { ...GOLDEN, concept: { count: 1 } }).expect(201)).body,
    );
    expect(res.concept).toEqual({ status: 'not_started', reason: 'off', run: null });
    expect(res.layout.lines).toEqual(GOLDEN_LAYOUT);
  });

  it('a concept needs an Idempotency-Key, checked before any room is made', async () => {
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    const r = await post(ho.token, { ...GOLDEN, concept: { count: 1 } }, null).expect(400);
    expect(err(r.body).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('golden concept request: one image_generate run whose words carry the layout', async () => {
    await setting('features.image_generate', { enabled: true });
    await setting('ai.capabilities', { image_generate: true, spatial_explain: false });
    const res = SpatialPlanResult.parse(
      (
        await post(ho.token, {
          ...GOLDEN,
          brief: { ...GOLDEN.brief, notes: 'Call 9876543210 before.' },
          concept: { count: 2, aspect: '4:3' },
        }).expect(201)
      ).body,
    );
    expect(res.concept.status).toBe('started');
    expect(res.concept.run).toMatchObject({
      capability: 'image_generate',
      status: 'queued',
      design_status: 'visual_concept',
    });
    const [run] = await h.db.sql<{ params: unknown }[]>`
      SELECT params FROM ai_runs WHERE id = ${res.concept.run!.run_id}`;
    const params = json<{
      instruction: string;
      concepts: number;
      aspect: string;
      spatial_plan: Record<string, unknown>;
      concept?: unknown;
    }>(run!.params);
    expect(params).toMatchObject({
      concepts: 2,
      aspect: '4:3',
      spatial_plan: {
        design_project_id: res.design_project_id,
        prompt_version: 'spatial_plan.p1',
        layout_lines: 6,
        rules: 0,
      },
    });
    expect(params.concept).toBeUndefined();
    const lines = params.instruction.split('\n');
    expect(lines[0]).toMatch(/^A realistic interior photograph of one room/);
    expect(lines[1]).toBe('Room: bedroom.');
    expect(lines[2]).toBe('Layout to follow (keep every piece where it is said to be):');
    expect(lines.slice(3, 9)).toEqual(GOLDEN_LAYOUT.map((l) => `- ${l}`));
    expect(lines[9]).toBe(
      'Furniture: Queen bed; Wardrobe with sliding doors; Two bedside tables; A jhoola swing.',
    );
    expect(params.instruction).not.toContain('9876543210');
    const steps = await h.db.sql<{ step: string; outcome: string }[]>`
      SELECT step, outcome FROM ai_run_events
       WHERE run_id = ${res.concept.run!.run_id} AND step LIKE 'spatial_plan.%'`;
    expect(steps.find((s) => s.step === 'spatial_plan.concept')?.outcome).toBe('started');
    expect(steps.find((s) => s.step === 'spatial_plan.scene')?.outcome).toBe('done');
  });

  it('files the room under a workspace project only when it is the caller own (404 otherwise)', async () => {
    const [ws] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, kind, title, room_type)
      VALUES (${ho.userId}, 'workspace', 'Bedroom ideas', 'bedroom') RETURNING id`;
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${other.userId}`;
    const foreign = await post(other.token, { ...GOLDEN, workspace_project_id: ws!.id }).expect(
      404,
    );
    const missing = await post(other.token, {
      ...GOLDEN,
      workspace_project_id: randomUUID(),
    }).expect(404);
    expect(err(foreign.body).code).toBe(err(missing.body).code);
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${other.userId}`;
    expect(after[0]!.n).toBe(before[0]!.n);
    const mine = SpatialPlanResult.parse(
      (await post(ho.token, { ...GOLDEN, workspace_project_id: ws!.id }).expect(201)).body,
    );
    const [row] = await h.db.sql<{ source_workspace_project_id: string }[]>`
      SELECT source_workspace_project_id FROM design_projects WHERE id = ${mine.design_project_id}`;
    expect(row!.source_workspace_project_id).toBe(ws!.id);
  });
});
