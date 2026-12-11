import { randomUUID } from 'node:crypto';
import {
  DEFAULT_EXECUTOR_LIMITS as BASE_LIMITS,
  PlanScene,
  type PlanFurniture,
} from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import { applyPlanCommands, COMPILER_VERSION, createBlankPlan, specHash } from '@tatva/design';
import { geomArtefactKey, geomStorageKey, Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeometryExecutor, GeometryExecutorId, GeometryResult } from '@tatva/contracts';
import { runGeomCacheSweep } from '../src/geometry/cache-sweep';
import { createWorkerExecutors, type WorkerExecutors } from '../src/geometry/executor/registry';
import { runGeomEval, type GeomEvalDeps } from '../src/geometry/geom-eval';
import { BackwardsMove, moveRows } from '../src/geometry/lifecycle';
import { runGeomReaper } from '../src/geometry/reaper';

/**
 * AHS-P02.4: the `geom-eval` job against a real database and object store, with the real Manifold
 * child process. The payload names a row; the spec always comes from the stored plan version.
 */
// A generous wall clock: the full check runs suites in parallel on a loaded machine.
const DEFAULT_EXECUTOR_LIMITS = { ...BASE_LIMITS, wall_ms: 15_000 };
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});
const executors = createWorkerExecutors('test');
const deps = (): GeomEvalDeps => ({ sql: temp.sql, storage, executors, pollMs: 20 });

function scene(height = 750): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Geometry'), [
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
  return applyPlanCommands(PlanScene.parse({ ...p, furniture: [table] }), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: height },
    },
  ]);
}

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800002401', 'Geometry owner', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  // AHS-P02.9: these cases build with Manifold (seed 129 leaves the executor switch off), and the
  // job timeout is widened like the wall clock above, for a loaded machine.
  await temp.sql`UPDATE settings SET value = 'true'::jsonb WHERE key = 'geometry.executor_enabled'`;
  await temp.sql`UPDATE settings SET value = value || '{"geom_eval":60000}'::jsonb
                  WHERE key = 'ai.timeouts_ms'`;
});
afterAll(async () => {
  await temp?.drop();
});

async function planWith(s: PlanScene) {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${owner}, 'Geometry', 1)
    RETURNING id`;
  await temp.sql`
    INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
    VALUES (${p!.id}, 1, ${JSON.stringify(s)}::jsonb, '[]'::jsonb, 0, 0, 'rule_checked', ${owner})`;
  return p!.id;
}

async function queued(planId: string, hash: string, executor = 'manifold', version?: string) {
  const v = version ?? executors.get(executor as 'manifold').version;
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO geometry_jobs (plan_id, plan_version, object_id, requested_by, spec_hash, executor_id,
                               executor_version, compiler_version, limits)
    VALUES (${planId}, 1, 'table_1', ${owner}, ${hash}, ${executor}, ${v}, ${COMPILER_VERSION},
            ${JSON.stringify(DEFAULT_EXECUTOR_LIMITS)}::jsonb)
    RETURNING id`;
  return r!.id;
}

const payload = (id: string, planId: string, hash: string, extra: object = {}) => ({
  geometry_job_id: id,
  run_id: null,
  plan_id: planId,
  plan_version: 1,
  object_id: 'table_1',
  spec_hash: hash,
  outputs: ['glb', 'inspection'],
  limits: DEFAULT_EXECUTOR_LIMITS,
  ...extra,
});

const row = async (id: string) =>
  (
    await temp.sql<
      {
        status: string;
        error_code: string | null;
        glb_file_id: string | null;
        inspection: { parts: { part_id: string; bbox_mm: number[][] }[] } | null;
        wall_ms: number | null;
        exit_code: number | null;
      }[]
    >`SELECT status, error_code, glb_file_id, inspection, wall_ms, exit_code
        FROM geometry_jobs WHERE id = ${id}`
  )[0]!;

const specOf = (s: PlanScene) => s.furniture[0]!.part_spec!;

/**
 * AHS-P02.7: a stored `part_model` run holding a proposal for `table_1` at version 1, as
 * `PlanPartAiService` stores it (`output.part_proposal`, the proposal id is the run id).
 */
async function proposalRun(planId: string, height: number, user = owner) {
  const spec = specOf(scene(height));
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version,
                         input_hash, input_file_ids, params, consent_version, data_left_india)
    VALUES (${user}, 'part_model'::ai_capability, 'done'::ai_run_status, 'fake', 'fake-1', 'local',
            'p1', ${'b'.repeat(64)}, '{}'::uuid[],
            ${JSON.stringify({ plan_id: planId, base_version: 1, object_id: 'table_1' })}::jsonb,
            'ai-processing-0', false)
    RETURNING id`;
  const id = r!.id;
  const result = {
    kind: 'proposal',
    proposal: {
      proposal_id: id,
      plan_id: planId,
      base_version: 1,
      object_id: 'table_1',
      spec,
      spec_hash: await specHash(spec),
      diff: [],
      missing: [],
      expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    },
    summary: 'A lower table.',
  };
  await temp.sql`UPDATE ai_runs SET output = ${JSON.stringify({ part_proposal: result })}::jsonb
                  WHERE id = ${id}`;
  return { id, hash: await specHash(spec) };
}

async function queuedFor(planId: string, hash: string, runId: string) {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO geometry_jobs (plan_id, plan_version, object_id, requested_by, run_id, spec_hash,
                               executor_id, executor_version, compiler_version, limits)
    VALUES (${planId}, 1, 'table_1', ${owner}, ${runId}, ${hash}, 'manifold',
            ${executors.get('manifold').version}, ${COMPILER_VERSION},
            ${JSON.stringify(DEFAULT_EXECUTOR_LIMITS)}::jsonb)
    RETURNING id`;
  return r!.id;
}

describe('geom-eval', () => {
  it('builds the preview, stores a private GLB once and finishes every row of the artefact', async () => {
    const s = scene();
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const a = await queued(planId, hash);
    const b = await queued(planId, hash);
    expect(await runGeomEval(deps(), payload(a, planId, hash))).toBe('done');
    const ra = await row(a);
    const rb = await row(b);
    expect(ra).toMatchObject({ status: 'done', error_code: null, exit_code: 0 });
    expect(rb.status).toBe('done');
    expect(rb.glb_file_id).toBe(ra.glb_file_id);
    const top = ra.inspection!.parts.find((p) => p.part_id === 'top')!;
    expect(top.bbox_mm).toEqual([
      [0, 0, 725],
      [1200, 600, 750],
    ]);
    expect(ra.wall_ms).toBeGreaterThan(0);
    const [f] = await temp.sql<
      { purpose: string; visibility: string; storage_key: string; moderation_status: string }[]
    >`
      SELECT purpose, visibility, storage_key, moderation_status FROM files WHERE id = ${ra.glb_file_id}`;
    const ex = executors.get('manifold');
    expect(f).toEqual({
      purpose: 'geometry_preview',
      visibility: 'private',
      moderation_status: 'not_applicable',
      storage_key: geomStorageKey('manifold', ex.version, hash, 'model.glb'),
    });
    expect(geomArtefactKey(hash, 'manifold', ex.version)).toMatch(/^[0-9a-f]{64}$/);
    // The b job's own run finds nothing queued.
    expect(await runGeomEval(deps(), payload(b, planId, hash))).toBe('skipped');

    // A later build of the same artefact reuses the same file row.
    const c = await queued(planId, hash);
    expect(await runGeomEval(deps(), payload(c, planId, hash))).toBe('done');
    expect((await row(c)).glb_file_id).toBe(ra.glb_file_id);
  });

  it('refuses a payload that carries a program or a spec', async () => {
    const s = scene(740);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash);
    const program = '{"format":"tatva-solid-ops@1"}';
    expect(await runGeomEval(deps(), payload(id, planId, hash, { program }))).toBe('refused');
    expect(await runGeomEval(deps(), payload(id, planId, hash, { spec: specOf(s) }))).toBe(
      'refused',
    );
    expect((await row(id)).status).toBe('queued');
  });

  it('fails as INTERNAL when the stored spec does not hash to the row', async () => {
    const s = scene(730);
    const planId = await planWith(s);
    const wrong = 'a'.repeat(64);
    const id = await queued(planId, wrong);
    expect(await runGeomEval(deps(), payload(id, planId, wrong))).toBe('failed');
    expect(await row(id)).toMatchObject({
      status: 'failed',
      error_code: 'INTERNAL',
      glb_file_id: null,
    });
  });

  it('fails as INTERNAL when the payload does not match its row (a proposal run id)', async () => {
    const s = scene(720);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash);
    expect(await runGeomEval(deps(), payload(id, planId, hash, { run_id: randomUUID() }))).toBe(
      'failed',
    );
    expect((await row(id)).error_code).toBe('INTERNAL');
  });

  it('skips a row cancelled before pick-up', async () => {
    const s = scene(710);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash);
    await temp.sql`UPDATE geometry_jobs SET cancel_requested_at = now() WHERE id = ${id}`;
    expect(await runGeomEval(deps(), payload(id, planId, hash))).toBe('cancelled');
    expect(await row(id)).toMatchObject({ status: 'cancelled', error_code: 'CANCELLED' });
  });

  it('kills the child when every row it serves is cancelled while it runs', async () => {
    const s = scene(700);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash);
    const run = runGeomEval(deps(), payload(id, planId, hash));
    // Cancel as soon as the row is running.
    for (let i = 0; i < 100; i++) {
      const [r] = await temp.sql<
        { status: string }[]
      >`SELECT status FROM geometry_jobs WHERE id = ${id}`;
      if (r!.status === 'running') break;
      await new Promise((ok) => setTimeout(ok, 5));
    }
    await temp.sql`UPDATE geometry_jobs SET cancel_requested_at = now() WHERE id = ${id}`;
    expect(await run).toBe('cancelled');
    expect(await row(id)).toMatchObject({
      status: 'cancelled',
      error_code: 'CANCELLED',
      glb_file_id: null,
    });
  });

  it('runs the ts-box executor through the same checks', async () => {
    const s = scene(690);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash, 'ts-box');
    expect(await runGeomEval(deps(), payload(id, planId, hash))).toBe('done');
    expect((await row(id)).status).toBe('done');
  });

  it('AHS-P10.4 flood: forty identical requests run the child once and finish every row', async () => {
    const s = scene(670);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const ids = await Promise.all(Array.from({ length: 40 }, () => queued(planId, hash)));
    let runs = 0;
    const counting: GeomEvalDeps['executors'] = {
      get(id) {
        const ex = executors.get(id);
        return {
          ...ex,
          evaluate: (job, signal) => {
            runs++;
            return ex.evaluate(job, signal);
          },
        };
      },
    };
    const outcomes = await Promise.all(
      ids.map((id) => runGeomEval({ ...deps(), executors: counting }, payload(id, planId, hash))),
    );
    expect(runs).toBe(1);
    expect(outcomes.filter((o) => o === 'done')).toHaveLength(1);
    // A request that read its row while it was still queued may see no live row left: 'cancelled'.
    expect(
      outcomes.filter((o) => o !== 'done').every((o) => o === 'skipped' || o === 'cancelled'),
    ).toBe(true);
    const [left] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM geometry_jobs WHERE id = ANY(${ids}::uuid[]) AND status <> 'done'`;
    expect(left!.n).toBe(0);
  });

  it('AHS-P10.4 flood: one spec requested by many pieces counts as one run, not many', async () => {
    // Before AHS-P10.4 the limit counted running rows: one artefact served to three pieces
    // filled the limit of 2 and delayed every other member's preview.
    const busy = await planWith(scene(660));
    const busyHash = 'b'.repeat(64);
    const busyIds = await Promise.all([1, 2, 3].map(() => queued(busy, busyHash)));
    await temp.sql`
      UPDATE geometry_jobs SET status = 'running', started_at = now() WHERE id = ANY(${busyIds}::uuid[])`;
    try {
      const s = scene(650);
      const planId = await planWith(s);
      const hash = await specHash(specOf(s));
      const id = await queued(planId, hash);
      const delayed = (): Promise<never> =>
        Promise.reject(new Error('delayed by the concurrency limit'));
      expect(await runGeomEval({ ...deps(), delay: delayed }, payload(id, planId, hash))).toBe(
        'done',
      );
    } finally {
      await temp.sql`
        UPDATE geometry_jobs SET status = 'failed', error_code = 'INTERNAL', finished_at = now()
         WHERE id = ANY(${busyIds}::uuid[])`;
    }
  });

  it('returns gone for a row that no longer exists', async () => {
    const s = scene(680);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    expect(await runGeomEval(deps(), payload(randomUUID(), planId, hash))).toBe('geometry_gone');
  });

  it('builds a proposal preview from the run, not from the stored plan (AHS-P02.7)', async () => {
    // The stored plan says 750 mm; the proposal says 660 mm: the preview is the proposal.
    const planId = await planWith(scene(750));
    const { id: runId, hash } = await proposalRun(planId, 660);
    const id = await queuedFor(planId, hash, runId);
    expect(await runGeomEval(deps(), payload(id, planId, hash, { run_id: runId }))).toBe('done');
    const r = await row(id);
    expect(r.status).toBe('done');
    const top = r.inspection!.parts.find((p) => p.part_id === 'top')!;
    expect(top.bbox_mm[1]![2]).toBe(660);
  });

  it("fails a proposal preview whose run is another member's, another plan's or deleted", async () => {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role)
      VALUES ('+919800002402', 'Someone else', 'active', 'homeowner') RETURNING id`;
    const planId = await planWith(scene(750));
    const otherPlan = await planWith(scene(750));
    const cases = [
      await proposalRun(planId, 650, u!.id),
      await proposalRun(otherPlan, 640),
      await proposalRun(planId, 630),
    ];
    await temp.sql`UPDATE ai_runs SET deleted_at = now() WHERE id = ${cases[2]!.id}`;
    for (const c of cases) {
      const id = await queuedFor(planId, c.hash, c.id);
      expect(await runGeomEval(deps(), payload(id, planId, c.hash, { run_id: c.id }))).toBe(
        'failed',
      );
      expect(await row(id)).toMatchObject({ error_code: 'INTERNAL', glb_file_id: null });
    }
  });

  it('fails a proposal preview whose spec does not hash to the row', async () => {
    const planId = await planWith(scene(750));
    const { id: runId } = await proposalRun(planId, 620);
    const wrong = 'c'.repeat(64);
    const id = await queuedFor(planId, wrong, runId);
    expect(await runGeomEval(deps(), payload(id, planId, wrong, { run_id: runId }))).toBe('failed');
    expect((await row(id)).error_code).toBe('INTERNAL');
  });
});

/** AHS-P02.9: the job lifecycle, the switches at pick-up, the timeout, the reaper and the sweep. */
describe('geom-eval lifecycle (AHS-P02.9)', () => {
  const setValue = (key: string, value: unknown) =>
    temp.sql`INSERT INTO settings (key, value, description)
             VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  /** Wraps the real executors and records which ids were asked for. */
  const spying = (inner: WorkerExecutors = executors) => {
    const asked: GeometryExecutorId[] = [];
    const ex: WorkerExecutors = {
      get(id) {
        asked.push(id);
        return inner.get(id);
      },
    };
    return { asked, deps: (): GeomEvalDeps => ({ ...deps(), executors: ex }) };
  };
  const events = (runId: string) =>
    temp.sql<{ step: string; outcome: string; detail: Record<string, unknown> }[]>`
      SELECT step, outcome, detail FROM ai_run_events WHERE run_id = ${runId}`;

  it('refuses a backwards move and never rewrites an ended row', async () => {
    const s = scene(611);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash);
    expect(await runGeomEval(deps(), payload(id, planId, hash))).toBe('done');
    await expect(moveRows(temp.sql, [id], 'done', 'running')).rejects.toBeInstanceOf(BackwardsMove);
    // A late write that expects `running` changes nothing on a `done` row.
    expect(await moveRows(temp.sql, [id], 'running', 'failed', 'TIMED_OUT')).toEqual([]);
    expect((await row(id)).status).toBe('done');
  });

  it('kill switch: ends the queued rows at pick-up without starting the child', async () => {
    const s = scene(612);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const id = await queued(planId, hash);
    const spy = spying();
    await setValue('ai.kill_switch', true);
    try {
      expect(await runGeomEval(spy.deps(), payload(id, planId, hash))).toBe('cancelled');
    } finally {
      await setValue('ai.kill_switch', false);
    }
    expect(spy.asked).toEqual([]);
    expect(await row(id)).toMatchObject({ status: 'cancelled', error_code: 'CANCELLED' });
  });

  it('pause: geom_eval stops the run, another capability does not', async () => {
    const s = scene(613);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const first = await queued(planId, hash);
    await setValue('ai.paused_capabilities', ['geom_eval']);
    try {
      expect(await runGeomEval(deps(), payload(first, planId, hash))).toBe('cancelled');
      expect((await row(first)).error_code).toBe('CANCELLED');
      await setValue('ai.paused_capabilities', ['room_redesign', 'part_model']);
      const second = await queued(planId, hash);
      expect(await runGeomEval(deps(), payload(second, planId, hash))).toBe('done');
    } finally {
      await setValue('ai.paused_capabilities', []);
    }
  });

  it('pause: part_model ends a proposal preview and writes its preview event', async () => {
    const planId = await planWith(scene(750));
    const { id: runId, hash } = await proposalRun(planId, 614);
    const id = await queuedFor(planId, hash, runId);
    await setValue('ai.paused_capabilities', ['part_model']);
    try {
      expect(await runGeomEval(deps(), payload(id, planId, hash, { run_id: runId }))).toBe(
        'cancelled',
      );
    } finally {
      await setValue('ai.paused_capabilities', []);
    }
    expect(await row(id)).toMatchObject({ status: 'cancelled', error_code: 'CANCELLED' });
    const ev = await events(runId);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ step: 'preview', outcome: 'cancelled' });
  });

  it('executor switch off: a Manifold row ends without the child; a ts-box row builds', async () => {
    const s = scene(615);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const spy = spying();
    await setValue('geometry.executor_enabled', false);
    try {
      const manifoldRow = await queued(planId, hash);
      expect(await runGeomEval(spy.deps(), payload(manifoldRow, planId, hash))).toBe('cancelled');
      expect(spy.asked).toEqual([]);
      expect((await row(manifoldRow)).error_code).toBe('CANCELLED');
      const boxRow = await queued(planId, hash, 'ts-box');
      expect(await runGeomEval(spy.deps(), payload(boxRow, planId, hash))).toBe('done');
      // Only ts-box was asked for: Manifold (and no Sculta binary) was never started.
      expect(spy.asked).toEqual(['ts-box']);
      expect((await row(boxRow)).glb_file_id).not.toBeNull();
    } finally {
      await setValue('geometry.executor_enabled', true);
    }
  });

  it('times out the whole job from ai.timeouts_ms.geom_eval and records the measurements', async () => {
    const s = scene(616);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const real = executors.get('manifold');
    // An engine that never answers until it is stopped (a stalled child).
    const stalled: GeometryExecutor = {
      id: 'manifold',
      version: real.version,
      capabilities: real.capabilities,
      health: () => Promise.resolve({ ok: true }),
      evaluate: (_job, signal) =>
        new Promise<GeometryResult>((resolve) =>
          signal?.addEventListener('abort', () =>
            resolve({
              ok: false,
              exit_code: null,
              error_code: 'CANCELLED',
              outputs: {},
              inspection: null,
              metrics: { wall_ms: 1_000, cpu_ms: 0, peak_rss_kb: 1_024 },
            }),
          ),
        ),
    };
    const id = await queued(planId, hash);
    await temp.sql`UPDATE settings SET value = value || '{"geom_eval":1000}'::jsonb
                    WHERE key = 'ai.timeouts_ms'`;
    const started = Date.now();
    try {
      expect(
        await runGeomEval(
          { ...deps(), executors: { get: () => stalled } },
          payload(id, planId, hash),
        ),
      ).toBe('failed');
    } finally {
      await temp.sql`UPDATE settings SET value = value || '{"geom_eval":60000}'::jsonb
                      WHERE key = 'ai.timeouts_ms'`;
    }
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await row(id)).toMatchObject({
      status: 'failed',
      error_code: 'TIMED_OUT',
      wall_ms: 1000,
    });
  });

  it('writes one preview event per run with the measurements, never the program', async () => {
    const planId = await planWith(scene(750));
    const { id: runId, hash } = await proposalRun(planId, 617);
    const id = await queuedFor(planId, hash, runId);
    expect(await runGeomEval(deps(), payload(id, planId, hash, { run_id: runId }))).toBe('done');
    const ev = await events(runId);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.step).toBe('preview');
    expect(ev[0]!.outcome).toBe('ok');
    expect(ev[0]!.detail).toMatchObject({ geometry_job_id: id, status: 'done', spec_hash: hash });
    expect(typeof ev[0]!.detail.wall_ms).toBe('number');
    expect(JSON.stringify(ev[0]!.detail).length).toBeLessThan(2_048);
    expect(JSON.stringify(ev[0]!.detail)).not.toContain('program');
  });

  it('reaper: fails a running row past twice its timeout, leaves a fresh one', async () => {
    const s = scene(618);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const old = await queued(planId, hash);
    const fresh = await queued(planId, hash);
    // A worker died (or its child was stopped with SIGSTOP) 5 minutes ago; another just started.
    await temp.sql`UPDATE geometry_jobs SET status = 'running', started_at = now() - interval '5 minutes'
                    WHERE id = ${old}`;
    await temp.sql`UPDATE geometry_jobs SET status = 'running', started_at = now() WHERE id = ${fresh}`;
    const removed: string[] = [];
    const result = await runGeomReaper(temp.sql, {
      queue: {
        getJob: (jobId) =>
          Promise.resolve({
            getState: () => Promise.resolve('waiting'),
            remove: () => {
              removed.push(jobId);
              return Promise.resolve();
            },
          }),
      },
    });
    expect(result.timedOut).toBeGreaterThanOrEqual(1);
    expect(await row(old)).toMatchObject({ status: 'failed', error_code: 'TIMED_OUT' });
    expect((await row(fresh)).status).toBe('running');
    expect(removed.length).toBeGreaterThanOrEqual(1);
    // The worker finishing late changes nothing: the move expects `running`.
    expect(await moveRows(temp.sql, [old], 'running', 'done')).toEqual([]);
    await temp.sql`UPDATE geometry_jobs SET status = 'failed', finished_at = now() WHERE id = ${fresh}`;
  });

  it('reaper: keeps the queue job while a live row of the artefact still waits on it', async () => {
    const s = scene(620);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const asked = await queued(planId, hash);
    const live = await queued(planId, hash);
    // One row asked to stop long ago; its sibling still waits on the same queue job.
    await temp.sql`UPDATE geometry_jobs SET cancel_requested_at = now(),
                     created_at = now() - interval '5 minutes' WHERE id = ${asked}`;
    const removed: string[] = [];
    const result = await runGeomReaper(temp.sql, {
      queue: {
        getJob: (jobId) =>
          Promise.resolve({
            getState: () => Promise.resolve('waiting'),
            remove: () => {
              removed.push(jobId);
              return Promise.resolve();
            },
          }),
      },
    });
    expect(result.cancelled).toBeGreaterThanOrEqual(1);
    expect(await row(asked)).toMatchObject({ status: 'cancelled', error_code: 'CANCELLED' });
    expect((await row(live)).status).toBe('queued');
    expect(removed).toEqual([]);
    await temp.sql`UPDATE geometry_jobs SET status = 'cancelled', finished_at = now() WHERE id = ${live}`;
  });

  it('sweep: deletes only old failed or cancelled rows and unused preview files', async () => {
    const s = scene(619);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    const oldFailed = await queued(planId, hash);
    const newFailed = await queued(planId, hash);
    const oldDone = await queued(planId, hash);
    await temp.sql`UPDATE geometry_jobs SET status = 'failed', error_code = 'INTERNAL',
                     finished_at = now() - interval '200 days' WHERE id = ${oldFailed}`;
    await temp.sql`UPDATE geometry_jobs SET status = 'cancelled', error_code = 'CANCELLED',
                     finished_at = now() - interval '10 days' WHERE id = ${newFailed}`;
    const file = async (key: string, ageDays: number) => {
      const [f] = await temp.sql<{ id: string }[]>`
        INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                           scan_status, exif_stripped, moderation_status, upload_completed_at,
                           created_at)
        VALUES (${owner}, 'geometry_preview', 'private', ${key}, 'model/gltf-binary', 4,
                ${'0'.repeat(64)}, 'clean', true, 'not_applicable', now(),
                now() - make_interval(days => ${ageDays}))
        RETURNING id`;
      await storage.write(key, Buffer.from('glTF'), 'model/gltf-binary');
      return f!.id;
    };
    const unusedKey = `geom/test/${randomUUID()}/model.glb`;
    const usedKey = `geom/test/${randomUUID()}/model.glb`;
    const youngKey = `geom/test/${randomUUID()}/model.glb`;
    const unused = await file(unusedKey, 40);
    const used = await file(usedKey, 40);
    const young = await file(youngKey, 5);
    // The done row points at the unused file and is old; a recent row asks for the used one.
    await temp.sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${unused},
                     created_at = now() - interval '40 days', finished_at = now() - interval '40 days'
                    WHERE id = ${oldDone}`;
    const recent = await queued(planId, hash);
    await temp.sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${used}, finished_at = now()
                    WHERE id = ${recent}`;
    const removed: string[] = [];
    const result = await runGeomCacheSweep({
      sql: temp.sql,
      storage: {
        remove: async (key: string) => {
          removed.push(key);
          await storage.remove(key);
        },
      },
    });
    expect(result.rowsDeleted).toBeGreaterThanOrEqual(1);
    const left = await temp.sql<{ id: string }[]>`
      SELECT id FROM geometry_jobs WHERE id IN (${oldFailed}, ${newFailed}, ${oldDone})`;
    expect(left.map((r) => r.id).sort()).toEqual([newFailed, oldDone].sort());
    const deleted = await temp.sql<{ id: string; gone: boolean }[]>`
      SELECT id, deleted_at IS NOT NULL AS gone FROM files WHERE id IN (${unused}, ${used}, ${young})`;
    expect(Object.fromEntries(deleted.map((r) => [r.id, r.gone]))).toEqual({
      [unused]: true,
      [used]: false,
      [young]: false,
    });
    expect(removed).toContain(unusedKey);
    expect(removed).not.toContain(usedKey);
    expect(removed).not.toContain(youngKey);
  });
});
