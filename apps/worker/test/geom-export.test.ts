import { randomUUID } from 'node:crypto';
import {
  DEFAULT_EXECUTOR_LIMITS as BASE_LIMITS,
  PART_EXPORT_LABELS,
  PlanScene,
  type PlanFurniture,
} from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import {
  applyPlanCommands,
  checkGlb,
  COMPILER_VERSION,
  createBlankPlan,
  parseGlb,
  specHash,
} from '@tatva/design';
import { Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runGeomExport } from '../src/exports/geom-export';
import { createWorkerExecutors } from '../src/geometry/executor/registry';
import { runGeomEval, type GeomEvalDeps } from '../src/geometry/geom-eval';

/**
 * AHS-P03.5: the `geom-export` job against a real database and object store. The preview is built
 * first by the real `geom-eval` (Manifold child process); the export then reads that cached GLB,
 * never builds, and stores a private `plan_export` file with its label in the file.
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
    VALUES ('+919800002451', 'Export owner', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  // AHS-P02.9: the preview is built with Manifold (seed 129 leaves the executor switch off), and the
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

/** Builds the piece's preview with the real executor, as the API's request would queue it. */
async function build(planId: string, s: PlanScene) {
  const hash = await specHash(s.furniture[0]!.part_spec!);
  const id = await queued(planId, hash);
  const out = await runGeomEval(deps(), {
    geometry_job_id: id,
    run_id: null,
    plan_id: planId,
    plan_version: 1,
    object_id: 'table_1',
    spec_hash: hash,
    outputs: ['glb', 'inspection'],
    limits: DEFAULT_EXECUTOR_LIMITS,
  });
  expect(out).toBe('done');
  return hash;
}

async function exportRow(planId: string, kind: 'part_glb' | 'step_draft') {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id, options)
    VALUES (${planId}, 1, ${kind}, ${owner}, ${JSON.stringify({ object_id: 'table_1' })}::jsonb)
    RETURNING id`;
  return r!.id;
}

const data = (id: string, planId: string, format: 'part_glb' | 'step_draft') => ({
  export_id: id,
  plan_id: planId,
  plan_version: 1,
  object_id: 'table_1',
  format,
});

async function stored(id: string) {
  const [r] = await temp.sql<
    {
      status: string;
      stage: string;
      failure_reason: string | null;
      storage_key: string | null;
      mime: string | null;
      purpose: string | null;
    }[]
  >`SELECT e.status, e.stage, e.failure_reason, f.storage_key, f.mime, f.purpose::text AS purpose
      FROM plan_exports e LEFT JOIN files f ON f.id = e.file_id WHERE e.id = ${id}`;
  return r!;
}

describe('geom-export (AHS-P03.5)', () => {
  it('part_glb: the cached preview, labelled, as a private plan_export file', async () => {
    const s = scene(745);
    const planId = await planWith(s);
    const hash = await build(planId, s);
    const [before] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM geometry_jobs`;
    const id = await exportRow(planId, 'part_glb');
    expect(await runGeomExport({ sql: temp.sql, storage }, data(id, planId, 'part_glb'))).toBe(
      'ready',
    );
    const r = await stored(id);
    expect(r).toMatchObject({
      status: 'ready',
      stage: 'ready',
      mime: 'model/gltf-binary',
      purpose: 'plan_export',
    });
    const bytes = new Uint8Array(await storage.read(r.storage_key!, 64 * 1024 * 1024));
    checkGlb(bytes);
    const json = (
      parseGlb(bytes) as unknown as { json: { asset: { extras: Record<string, string> } } }
    ).json;
    expect(json.asset.extras).toMatchObject({
      tatva_label: PART_EXPORT_LABELS.part_glb,
      tatva_object_id: 'table_1',
      tatva_spec_hash: hash,
    });
    // Reused, not rebuilt: no new geometry row.
    const [after] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM geometry_jobs`;
    expect(after!.n).toBe(before!.n);
  }, 60_000);

  it('step_draft: an ISO 10303-21 file whose header says it is a draft', async () => {
    const s = scene(735);
    const planId = await planWith(s);
    await build(planId, s);
    const id = await exportRow(planId, 'step_draft');
    expect(await runGeomExport({ sql: temp.sql, storage }, data(id, planId, 'step_draft'))).toBe(
      'ready',
    );
    const r = await stored(id);
    expect(r.mime).toBe('model/step');
    const text = (await storage.read(r.storage_key!, 64 * 1024 * 1024)).toString('utf8');
    expect(text.startsWith('ISO-10303-21;\nHEADER;\n')).toBe(true);
    expect(text).toContain(`FILE_DESCRIPTION(('${PART_EXPORT_LABELS.step_draft}',`);
    expect(text.endsWith('END-ISO-10303-21;\n')).toBe(true);
  }, 60_000);

  it('fails without a finished preview, and skips a payload that does not match its row', async () => {
    const s = scene(725);
    const planId = await planWith(s);
    const id = await exportRow(planId, 'part_glb');
    expect(await runGeomExport({ sql: temp.sql, storage }, data(id, planId, 'step_draft'))).toBe(
      'skipped',
    );
    expect(await runGeomExport({ sql: temp.sql, storage }, data(id, planId, 'part_glb'))).toBe(
      'failed',
    );
    expect(await stored(id)).toMatchObject({
      status: 'failed',
      failure_reason: 'render',
      storage_key: null,
    });
  });

  it('refuses a payload that carries a spec, before any database call', async () => {
    expect(
      await runGeomExport(
        { sql: temp.sql, storage },
        { ...data(randomUUID(), randomUUID(), 'part_glb'), spec: {} },
      ),
    ).toBe('refused');
  });
});
