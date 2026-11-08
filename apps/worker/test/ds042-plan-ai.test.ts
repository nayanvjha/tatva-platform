import { createHash, randomUUID } from 'node:crypto';
import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION, runAiJob } from '../src/ai/run';
import { runDeletion } from '../src/jobs/deletion';

/**
 * DS-042 (D-DS-202, D-DS-203): the Studio's `plan_render` runs through J-30 on the fake and stores
 * its concepts as private `ai_output` files; the three text capabilities are not J-30 jobs; and a
 * Studio run is erased with the account.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let inputFile: string;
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
const log = { info: vi.fn(), warn: vi.fn() };
const deps = () => ({
  sql: temp.sql,
  storage,
  registry: new AiRegistry([new FakeAdapter()]),
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

async function newRun(
  userId: string,
  capability: string,
  params: Record<string, unknown>,
  inputs: string[],
) {
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, consent_version, data_left_india)
    VALUES (${userId}, ${capability}::ai_capability, 'fake', 'fake-image-1', 'local', 'p1', ${hash},
            ${`{${inputs.join(',')}}`}::uuid[], ${JSON.stringify(params)}::jsonb, 'ai-processing-0', false)
    RETURNING id`;
  return r!.id;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800004201', 'Kavya', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  // A clean snapshot of the 3D plan view (what DS-048 will capture), with a display variant.
  const bytes = await sharp({
    create: { width: 1200, height: 800, channels: 3, background: '#d8d2c6' },
  })
    .jpeg()
    .toBuffer();
  const id = randomUUID();
  const sha = createHash('sha256').update(bytes).digest('hex');
  await storage.write(keys.variant(id, 'display'), bytes, 'image/jpeg');
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at)
    VALUES (${id}, ${owner}, 'ai_input', 'private', ${keys.variant(id, 'display')}, 'image/jpeg', ${bytes.length},
            1200, 800, ${sha}, ${JSON.stringify({ display: keys.variant(id, 'display') })}::jsonb, 'clean', 'pending', true, now())`;
  inputFile = id;
});

afterAll(async () => {
  await temp?.drop();
});

beforeEach(() => resetFakeFailures());

describe('Studio capabilities on J-30 (DS-042)', () => {
  it('maps only plan_render to a worker operation', () => {
    expect(OPERATION.plan_render).toBe('editImage');
    for (const c of ['plan_brief', 'plan_edit', 'plan_explain'] as const)
      expect(OPERATION[c]).toBeUndefined();
  });

  it('a plan_render run on the fake stores its concepts through storeAiOutput as private ai_output files', async () => {
    // Seed 034's route: the fake image adapter, region local.
    const [routes] = await temp.sql<{ value: Record<string, unknown> }[]>`
      SELECT value FROM settings WHERE key = 'ai.routes'`;
    expect(routes!.value.plan_render).toEqual({
      primary: 'fake',
      model_id: 'fake-image-1',
      region: 'local',
    });
    const runId = await newRun(
      owner,
      'plan_render',
      { concepts: 2, instruction: 'Warm daylight' },
      [inputFile],
    );
    expect(await runAiJob(deps(), runId)).toMatchObject({ status: 'done' });
    const outs = await temp.sql<{ file_id: string; variant_index: number }[]>`
      SELECT file_id, variant_index FROM ai_run_outputs WHERE run_id = ${runId} ORDER BY variant_index`;
    expect(outs.map((o) => o.variant_index)).toEqual([0, 1]);
    const files = await temp.sql<
      { purpose: string; visibility: string; source_file_id: string; owner_user_id: string }[]
    >`
      SELECT purpose::text, visibility::text, source_file_id, owner_user_id FROM files
       WHERE id = ANY (${`{${outs.map((o) => o.file_id).join(',')}}`}::uuid[])`;
    expect(files).toHaveLength(2);
    for (const f of files)
      expect(f).toMatchObject({
        purpose: 'ai_output',
        visibility: 'private',
        source_file_id: inputFile,
        owner_user_id: owner,
      });
    const [run] = await temp.sql<
      { status: string; images_out: number; cost_paise: number; data_left_india: boolean }[]
    >`SELECT status::text, images_out, cost_paise, data_left_india FROM ai_runs WHERE id = ${runId}`;
    expect(run).toMatchObject({
      status: 'done',
      images_out: 2,
      cost_paise: 0,
      data_left_india: false,
    });
  });
});

describe('J-10 account deletion covers Studio runs (DS-042)', () => {
  it('erases a plan_edit run and its usage with the account', async () => {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role)
      VALUES ('+919800004202', 'Rohan', 'deletion_pending', 'homeowner') RETURNING id`;
    const id = u!.id;
    const hash = createHash('sha256').update(id).digest('hex');
    await temp.sql`
      INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, params, output,
                           consent_version, data_left_india)
      VALUES (${id}, 'plan_edit', 'done', 'p1', ${hash}, '{"user_text":"Add a study"}'::jsonb,
              '{"reply":"Noted.","tools":[],"flags":{"injection_suspected":false}}'::jsonb,
              'ai-processing-0', false)`;
    await temp.sql`INSERT INTO ai_usage (user_id, capability, period_start, count)
                   VALUES (${id}, 'plan_edit', current_date, 1)`;
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${id}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 minute')`;
    await runDeletion(temp.sql);
    const [left] = await temp.sql<{ runs: number; usage: number }[]>`
      SELECT (SELECT count(*)::int FROM ai_runs WHERE user_id = ${id}) AS runs,
             (SELECT count(*)::int FROM ai_usage WHERE user_id = ${id}) AS usage`;
    expect(left).toEqual({ runs: 0, usage: 0 });
  });
});
