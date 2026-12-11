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
import { createWorkerExecutors } from '../src/geometry/executor/registry';
import { runGeomEval, type GeomEvalDeps } from '../src/geometry/geom-eval';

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

  it('returns gone for a row that no longer exists', async () => {
    const s = scene(680);
    const planId = await planWith(s);
    const hash = await specHash(specOf(s));
    expect(await runGeomEval(deps(), payload(randomUUID(), planId, hash))).toBe('geometry_gone');
  });
});
