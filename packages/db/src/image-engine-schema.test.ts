import { getTableColumns } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/**
 * G-11 (migrations 0074, 0075, seed 073): the new capability values, the generation record fields
 * on `ai_runs` mirrored in `schema.ts`, their checks, the J-15 guard for masks, and a seed that
 * leaves every image capability and flag off and never routes to the fake adapter.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

beforeAll(async () => {
  temp = await createTempDatabase();
  await seed(temp.sql);
});
afterAll(async () => {
  await temp?.drop?.();
});

describe('0074 and 0075', () => {
  it('adds the five capability values and mirrors every ai_runs column', async () => {
    const caps = (
      await temp.sql<{ v: string }[]>`SELECT unnest(enum_range(NULL::ai_capability))::text AS v`
    ).map((r) => r.v);
    for (const c of [
      'image_generate',
      'image_outpaint',
      'image_enhance',
      'image_upscale',
      'image_to_video',
    ])
      expect(caps).toContain(c);
    const cols = (
      await temp.sql<
        { c: string }[]
      >`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'ai_runs'`
    ).map((r) => r.c);
    const mirrored: string[] = Object.values(getTableColumns(schema.aiRuns)).map(
      (c: { name: string }) => c.name,
    );
    expect(mirrored.sort()).toEqual(cols.sort());
    for (const c of ['project_id', 'negative_prompt', 'mask_file_id', 'credits_charged'])
      expect(cols).toContain(c);
  });

  it('checks the negative prompt length and a non-negative credit count; indexes exist', async () => {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role) VALUES ('+919800012001', 'Asha', 'active', 'homeowner') RETURNING id`;
    const run = (negative: string | null, credits: number) => temp.sql`
      INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash, params,
                           consent_version, data_left_india, negative_prompt, credits_charged)
      VALUES (${u!.id}, 'image_generate', 'done', 'fake', 'm', 'local', 'p1', ${'a'.repeat(64)}, '{}'::jsonb, 'x', false,
              ${negative}, ${credits})`;
    await expect(run('x'.repeat(1001), 0)).rejects.toThrow(/ai_runs_negative_ck/);
    await expect(run(null, -1)).rejects.toThrow(/ai_runs_credits_ck/);
    await run('clutter', 0);
    const idx = (
      await temp.sql<
        { i: string }[]
      >`SELECT indexname AS i FROM pg_indexes WHERE tablename = 'ai_runs'`
    ).map((r) => r.i);
    for (const i of ['ai_runs_project_idx', 'ai_runs_parent_idx', 'ai_runs_mask_idx'])
      expect(idx).toContain(i);
  });
});

describe('seed 073', () => {
  it('leaves every image capability and flag off, and never routes them to the fake adapter', async () => {
    const rows = Object.fromEntries(
      (
        await temp.sql<
          { key: string; value: unknown }[]
        >`SELECT key, value FROM settings WHERE key LIKE 'features.image_%' OR key IN ('ai.capabilities', 'ai.routes', 'ai.edit', 'ai.reaper')`
      ).map((r) => [r.key, r.value]),
    ) as Record<string, Record<string, unknown>>;
    for (const f of [
      'image_edit',
      'image_generate',
      'image_outpaint',
      'image_enhance',
      'image_upscale',
    ])
      expect(rows[`features.${f}`]).toEqual({ enabled: false });
    for (const c of [
      'room_edit',
      'image_generate',
      'image_outpaint',
      'image_enhance',
      'image_upscale',
    ])
      expect(rows['ai.capabilities']![c]).toBe(false);
    const routes = rows['ai.routes'] as Record<string, { primary: string } | undefined>;
    for (const c of ['image_outpaint', 'image_enhance', 'image_upscale'])
      expect(routes[c]?.primary).toBe('openai-image');
    expect(routes.image_generate).toBeUndefined();
    expect(rows['ai.edit']).toEqual({ feather_px: 4, aspect_tolerance: 0.02 });
    expect(
      (rows['ai.reaper'] as { per_capability: Record<string, number> }).per_capability,
    ).toMatchObject({ image_upscale: 5 });
    const prompts = await temp.sql<{ active: boolean }[]>`
      SELECT active FROM ai_prompts WHERE capability IN ('image_generate', 'image_outpaint', 'image_enhance', 'image_upscale')`;
    // Seed 073 stores one row per capability; AI3-07 (seed 102) adds four inactive concept prompts; AI3-11 (seed 108) adds the inactive spatial_plan.p1 row.
    expect(prompts.length).toBe(9);
    expect(prompts.every((p) => !p.active)).toBe(true);
  });
});
