import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AiRegistry, FAKE_FEATURES, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import type { ImageEditRequest } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { runAiRetention } from '../src/ai/retention';
import { rgbOf } from '../src/media/composite';
import { maskBits } from '../src/media/mask-raster';
import { MemoryStorage, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 09 (prompt 09 tests I.4 and I.10): region edits through J-30 on the fake adapter, an
 * in-memory object store (local SeaweedFS writes hang) and a real temp database.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };

const reader = (url: string) => {
  const key = decodeURIComponent(new URL(url).pathname.slice(1));
  const v = storage.objects.get(key);
  return v ? Promise.resolve(new Uint8Array(v)) : Promise.reject(new Error(`missing ${key}`));
};

class SpyFake extends FakeAdapter {
  seen: ImageEditRequest[] = [];
  override async editImage(req: ImageEditRequest) {
    this.seen.push(req);
    return super.editImage(req);
  }
}
/** An adapter that cannot take masks (the Gemini shape). */
class NoMaskFake extends SpyFake {
  override readonly features = { ...FAKE_FEATURES, mask: 'none' as const };
}
let fake: SpyFake;
const deps = (): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry: new AiRegistry([fake]),
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

const W = 800;
const H = 600;

/** A photo version: an `ai_input` with original and display variants, noise pixels. */
async function photoVersion(): Promise<{
  projectId: string;
  versionId: string;
  fileId: string;
  originalKey: string;
}> {
  const fileId = randomUUID();
  const originalKey = `files/${fileId}/original.jpg`;
  const displayKey = `files/${fileId}/display.jpg`;
  const jpeg = await sharp(randomBytes(W * H * 3), { raw: { width: W, height: H, channels: 3 } })
    .jpeg()
    .toBuffer();
  storage.objects.set(originalKey, jpeg);
  storage.objects.set(displayKey, jpeg);
  const sha = createHash('sha256').update(jpeg).digest('hex');
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${fileId}, ${owner}, 'ai_input', 'private', ${originalKey}, 'image/jpeg', ${jpeg.length}, ${W}, ${H}, ${sha},
            ${JSON.stringify({ original: originalKey, display: displayKey })}::jsonb,
            ${JSON.stringify({ original: { w: W, h: H }, display: { w: W, h: H } })}::jsonb,
            'clean', 'approved', true, now(), 'user_upload')`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type, kind)
    VALUES (${owner}, 'Living room', 'living', 'workspace') RETURNING id`;
  const [v] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p!.id}, ${owner}, 1, 'original', ${fileId}, ${fileId}, false) RETURNING id`;
  await temp.sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p!.id}`;
  return { projectId: p!.id, versionId: v!.id, fileId, originalKey };
}

const BOX = { kind: 'box', x: 0.25, y: 0.25, w: 0.5, h: 0.5, mode: 'paint' };

async function edit(
  base: { projectId: string; versionId: string; fileId: string },
  over: { kind?: string; scope?: string; selection?: unknown; test?: unknown } = {},
) {
  const [e] = await temp.sql<{ id: string }[]>`
    INSERT INTO workspace_edits (project_id, user_id, base_version_id, selection, kind, scope, instruction)
    VALUES (${base.projectId}, ${owner}, ${base.versionId}, ${JSON.stringify(over.selection ?? BOX)}::jsonb,
            ${over.kind ?? 'colour'}, ${over.scope ?? 'local'}, 'make the sofa deep olive')
    RETURNING id`;
  const runId = await newRun(temp.sql, owner, 'room_edit', {
    inputs: [base.fileId],
    params: {
      edit_id: e!.id,
      project_id: base.projectId,
      base_version_id: base.versionId,
      kind: over.kind ?? 'colour',
      scope: over.scope ?? 'local',
      instruction: 'make the sofa deep olive',
      ...(over.scope === 'whole' ? {} : { selection: over.selection ?? BOX }),
      feather_px: 8,
      ...(over.test ? { test: over.test } : {}),
    },
  });
  await temp.sql`UPDATE ai_runs SET prompt_version = 'e1', base_version_id = ${base.versionId} WHERE id = ${runId}`;
  await temp.sql`UPDATE workspace_edits SET run_id = ${runId} WHERE id = ${e!.id}`;
  return { editId: e!.id, runId };
}

async function usage(): Promise<number> {
  const [u] = await temp.sql<{ n: number }[]>`
    SELECT coalesce(sum(count), 0)::int AS n FROM ai_usage WHERE user_id = ${owner} AND capability = 'room_edit'`;
  return Number(u!.n);
}

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800009901');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  fake = new SpyFake(reader);
  resetFakeFailures();
  await setting(temp.sql, 'ai.routes', {
    room_edit: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    room_segment: { primary: 'fake', model_id: 'fake-seg-1', region: 'local' },
  });
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await setting(temp.sql, 'ai.capabilities', { room_edit: true, room_segment: true });
  await setting(temp.sql, 'ai.limits', { room_edit: { count: 20, period_days: 7, warn_at: 18 } });
  await setting(temp.sql, 'ai.concurrency', { room_edit: 4, room_segment: 4 });
  await temp.sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('room_edit success (ARD 09)', () => {
  it('makes an ai_edit version with its parent, keeps every outside pixel and records the checks', async () => {
    const base = await photoVersion();
    const { editId, runId } = await edit(base);
    const before = await usage();
    const out = await runAiJob(deps(), runId);
    expect(out.status).toBe('done');
    expect(await usage()).toBe(before + 1);

    // The adapter (mask exact) got the RGBA port mask at the master's size.
    const req = fake.seen[0]!;
    expect(req.mask).toBeDefined();
    expect(req.mask).toMatchObject({ width: W, height: H, mime: 'image/png' });
    expect(req.images[0]!.role).toBe('base');

    const [e] = await temp.sql<
      { status: string; result_version_id: string; mask_file_id: string }[]
    >`
      SELECT status, result_version_id, mask_file_id FROM workspace_edits WHERE id = ${editId}`;
    expect(e!.status).toBe('done');
    expect(e!.mask_file_id).not.toBeNull();
    const [v] = await temp.sql<
      {
        kind: string;
        source_version_id: string;
        edit_id: string;
        made_with_ai: boolean;
        file_id: string;
        original_file_id: string;
      }[]
    >`
      SELECT kind, source_version_id, edit_id, made_with_ai, file_id, original_file_id FROM redesign_versions WHERE id = ${e!.result_version_id}`;
    expect(v).toMatchObject({
      kind: 'ai_edit',
      source_version_id: base.versionId,
      edit_id: editId,
      made_with_ai: true,
      original_file_id: base.fileId,
    });
    const [p] = await temp.sql<{ current: string }[]>`
      SELECT current_redesign_version_id AS current FROM design_projects WHERE id = ${base.projectId}`;
    expect(p!.current).toBe(e!.result_version_id);

    const [o] = await temp.sql<{ checks: Record<string, unknown>; master: string }[]>`
      SELECT o.checks, f.storage_key AS master FROM ai_run_outputs o JOIN files f ON f.id = o.master_file_id
       WHERE o.run_id = ${runId}`;
    const checks = (typeof o!.checks === 'string' ? JSON.parse(o!.checks) : o!.checks) as {
      outside_mask: Record<string, number | string>;
      scope: string;
      current_moved: boolean;
    };
    expect(checks.scope).toBe('local');
    expect(checks.current_moved).toBe(false);
    expect(Object.keys(checks.outside_mask).sort()).toEqual(
      [
        'adapter_mask_mode',
        'feather_px',
        'final_changed_pixels',
        'mask_coverage',
        'provider_changed_ratio',
        'provider_mad',
      ].sort(),
    );
    expect(checks.outside_mask.final_changed_pixels).toBe(0);
    // The fake painted the leak colour outside the mask: the provider changed the outside...
    expect(Number(checks.outside_mask.provider_changed_ratio)).toBeGreaterThan(0.9);
    // ...and the stored master equals the base outside the mask, byte for byte.
    const master = await rgbOf(storage.objects.get(o!.master)!);
    const b = await rgbOf(storage.objects.get(base.originalKey)!);
    const [mf] = await temp.sql<
      { storage_key: string }[]
    >`SELECT storage_key FROM files WHERE id = ${e!.mask_file_id}`;
    const m = await maskBits(storage.objects.get(mf!.storage_key)!, W, H);
    let diff = 0;
    for (let px = 0; px < W * H; px++)
      if (
        !m[px] &&
        (master.data[px * 3] !== b.data[px * 3] ||
          master.data[px * 3 + 1] !== b.data[px * 3 + 1] ||
          master.data[px * 3 + 2] !== b.data[px * 3 + 2])
      )
        diff++;
    expect(diff).toBe(0);

    const steps = (
      await temp.sql<
        { step: string }[]
      >`SELECT step FROM ai_run_events WHERE run_id = ${runId} ORDER BY started_at, id`
    ).map((r) => r.step);
    for (const s of ['preparing_mask', 'calling_provider', 'compositing', 'checking', 'saving'])
      expect(steps).toContain(s);
    // The port mask is temporary.
    expect([...storage.objects.keys()].some((k) => k.includes('port-mask'))).toBe(false);
  });

  it('leaves current alone when it moved, and marks current_moved', async () => {
    const base = await photoVersion();
    const { editId, runId } = await edit(base);
    await temp.sql`UPDATE design_projects SET current_redesign_version_id = NULL WHERE id = ${base.projectId}`;
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    const [p] = await temp.sql<{ current: string | null }[]>`
      SELECT current_redesign_version_id AS current FROM design_projects WHERE id = ${base.projectId}`;
    expect(p!.current).toBeNull();
    const [o] = await temp.sql<{ checks: unknown }[]>`
      SELECT o.checks FROM ai_run_outputs o JOIN workspace_edits e ON e.run_id = o.run_id WHERE e.id = ${editId}`;
    const c = (typeof o!.checks === 'string' ? JSON.parse(o!.checks) : o!.checks) as {
      current_moved: boolean;
    };
    expect(c.current_moved).toBe(true);
  });

  it('stores a whole lighting edit as made, without a mask or outside checks', async () => {
    const base = await photoVersion();
    const { runId } = await edit(base, { kind: 'lighting', scope: 'whole' });
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    expect(fake.seen[0]!.mask).toBeUndefined();
    const [o] = await temp.sql<
      { checks: unknown }[]
    >`SELECT checks FROM ai_run_outputs WHERE run_id = ${runId}`;
    const c = (typeof o!.checks === 'string' ? JSON.parse(o!.checks) : o!.checks) as {
      scope: string;
      outside_mask: unknown;
    };
    expect(c).toMatchObject({ scope: 'whole', outside_mask: null });
  });

  it('never sends a mask to an adapter whose features say none, and still keeps the outside', async () => {
    fake = new NoMaskFake(reader);
    const base = await photoVersion();
    const { runId } = await edit(base, {
      selection: {
        kind: 'composite',
        parts: [BOX, { kind: 'box', x: 0, y: 0.8, w: 0.3, h: 0.2, mode: 'paint' }],
      },
    });
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    expect(fake.seen[0]!.mask).toBeUndefined();
    expect(fake.seen[0]!.instruction).toContain('The area to change is');
    const [o] = await temp.sql<
      { checks: unknown }[]
    >`SELECT checks FROM ai_run_outputs WHERE run_id = ${runId}`;
    const c = (typeof o!.checks === 'string' ? JSON.parse(o!.checks) : o!.checks) as {
      outside_mask: { final_changed_pixels: number; adapter_mask_mode: string };
    };
    expect(c.outside_mask).toMatchObject({ final_changed_pixels: 0, adapter_mask_mode: 'none' });
  });

  it('LIVE-02: with e2 active the edit keeps sacred objects and the camera, and records e2', async () => {
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e2'`;
    });
    try {
      const base = await photoVersion();
      const { runId } = await edit(base, {});
      const out = await runAiJob(deps(), runId);
      expect(out.status).toBe('done');
      expect(fake.seen[0]!.instruction).toContain('Religious and devotional objects');
      expect(fake.seen[0]!.instruction).toContain('Keep the camera position, angle, framing');
      const [r] = await temp.sql<
        { output: unknown }[]
      >`SELECT output FROM ai_runs WHERE id = ${runId}`;
      expect(JSON.stringify(r!.output)).toContain('"compiler_version":"e2"');
    } finally {
      await temp.sql`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await temp.sql`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e1'`;
    }
  });
});

describe('room_edit e4 (AIA-2)', () => {
  it('with e4 active the edit keeps the fixed elements too, and records e4', async () => {
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e4'`;
    });
    try {
      const base = await photoVersion();
      const { runId } = await edit(base, {});
      const out = await runAiJob(deps(), runId);
      expect(out.status).toBe('done');
      const said = fake.seen[0]!.instruction;
      expect(said).toContain('Religious and devotional objects');
      expect(said).toContain('Keep the camera position, angle, framing');
      expect(said).toContain('wall vents and ventilators, wall or window air conditioners');
      expect(said).toContain('Do not add a false ceiling');
      const [r] = await temp.sql<
        { output: unknown }[]
      >`SELECT output FROM ai_runs WHERE id = ${runId}`;
      expect(JSON.stringify(r!.output)).toContain('"compiler_version":"e4"');
    } finally {
      await temp.sql`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await temp.sql`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e1'`;
    }
  });
});

describe('room_edit e5 (window grilles and wall appliances)', () => {
  it('with e5 active the edit keeps grilles, frames and wall appliances too, and records e5', async () => {
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e5'`;
    });
    try {
      const base = await photoVersion();
      const { runId } = await edit(base, {});
      const out = await runAiJob(deps(), runId);
      expect(out.status).toBe('done');
      const said = fake.seen[0]!.instruction;
      expect(said).toContain('wall vents and ventilators, wall or window air conditioners');
      expect(said).toContain(
        'Window grilles and bars keep their exact pattern, arched or straight',
      );
      expect(said).toContain('AC units, coolers and geysers stay');
      const [r] = await temp.sql<
        { output: unknown }[]
      >`SELECT output FROM ai_runs WHERE id = ${runId}`;
      expect(JSON.stringify(r!.output)).toContain('"compiler_version":"e5"');
    } finally {
      await temp.sql`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await temp.sql`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e1'`;
    }
  });
});

describe('room_edit e6 (personal items, AIA-6)', () => {
  it('with e6 active the edit keeps personal items too, and records e6', async () => {
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e6'`;
    });
    try {
      const base = await photoVersion();
      const { runId } = await edit(base, {});
      const out = await runAiJob(deps(), runId);
      expect(out.status).toBe('done');
      const said = fake.seen[0]!.instruction;
      expect(said).toContain('Window grilles and bars keep their exact pattern');
      expect(said).toContain(
        "photo walls and collages, family photos, posters and banners, certificates, children's drawings",
      );
      const [r] = await temp.sql<
        { output: unknown }[]
      >`SELECT output FROM ai_runs WHERE id = ${runId}`;
      expect(JSON.stringify(r!.output)).toContain('"compiler_version":"e6"');
    } finally {
      await temp.sql`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await temp.sql`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e1'`;
    }
  });
});

describe('room_edit e7 (doors and small wall items, AIA-7)', () => {
  it('with e7 active the edit keeps each door face and the wall items too, and records e7', async () => {
    await temp.sql.begin(async (tx) => {
      await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e7'`;
    });
    try {
      const base = await photoVersion();
      const { runId } = await edit(base, {});
      const out = await runAiJob(deps(), runId);
      expect(out.status).toBe('done');
      const said = fake.seen[0]!.instruction;
      expect(said).toContain('family photos, posters and banners');
      expect(said).toContain(
        'Every door keeps its shape, panels or flush face, covering, colour and handle',
      );
      expect(said).toContain('mirrors, wall clocks, wall shelves, hooks and hanging rails');
      const [r] = await temp.sql<
        { output: unknown }[]
      >`SELECT output FROM ai_runs WHERE id = ${runId}`;
      expect(JSON.stringify(r!.output)).toContain('"compiler_version":"e7"');
    } finally {
      await temp.sql`UPDATE ai_prompts SET active = false WHERE capability = 'room_edit'`;
      await temp.sql`UPDATE ai_prompts SET active = true WHERE capability = 'room_edit' AND version = 'e1'`;
    }
  });
});

describe('room_edit failures leave the base untouched and return the use', () => {
  for (const fail of ['policy', '5xx', 'timeout'] as const) {
    it(`fail ${fail}`, async () => {
      const base = await photoVersion();
      const baseBytes = Buffer.from(storage.objects.get(base.originalKey)!);
      const { editId, runId } = await edit(base, { test: { fail } });
      const before = await usage();
      const out = await runAiJob(deps(), runId);
      expect(out.status).toBe(fail === 'policy' ? 'blocked_policy' : 'failed');
      expect(out.error_code).toBe(
        fail === 'policy'
          ? 'POLICY_BLOCKED'
          : fail === 'timeout'
            ? 'TIMED_OUT'
            : 'PROVIDER_UNAVAILABLE',
      );
      expect(await usage()).toBe(before);
      const [e] = await temp.sql<
        { status: string; failure_code: string; result_version_id: string | null }[]
      >`
        SELECT status, failure_code, result_version_id FROM workspace_edits WHERE id = ${editId}`;
      expect(e).toMatchObject({
        status: 'failed',
        failure_code: out.error_code,
        result_version_id: null,
      });
      const versions =
        await temp.sql`SELECT id FROM redesign_versions WHERE project_id = ${base.projectId}`;
      expect(versions).toHaveLength(1);
      const [p] = await temp.sql<{ current: string }[]>`
        SELECT current_redesign_version_id AS current FROM design_projects WHERE id = ${base.projectId}`;
      expect(p!.current).toBe(base.versionId);
      expect(storage.objects.get(base.originalKey)!.equals(baseBytes)).toBe(true);
      const [r] = await temp.sql<
        { progress: { use_returned?: boolean } }[]
      >`SELECT progress FROM ai_runs WHERE id = ${runId}`;
      expect(r!.progress.use_returned).toBe(true);
    });
  }

  it('fails CHECK_FAILED when the output aspect differs', async () => {
    class SquareFake extends SpyFake {
      override async editImage(req: ImageEditRequest) {
        const r = await super.editImage(req);
        const bytes = await sharp({
          create: { width: 512, height: 512, channels: 3, background: '#808080' },
        })
          .png()
          .toBuffer();
        return { ...r, concepts: [{ bytes, mime: 'image/png' as const, width: 512, height: 512 }] };
      }
    }
    fake = new SquareFake(reader);
    const base = await photoVersion();
    const { editId, runId } = await edit(base);
    const out = await runAiJob(deps(), runId);
    expect(out.error_code).toBe('CHECK_FAILED');
    const [e] = await temp.sql<
      { status: string }[]
    >`SELECT status FROM workspace_edits WHERE id = ${editId}`;
    expect(e!.status).toBe('failed');
  });
});

describe('room_segment', () => {
  it('stores one mask per label with bounds and a hit grid', async () => {
    const base = await photoVersion();
    const runId = await newRun(temp.sql, owner, 'room_segment', {
      inputs: [base.fileId],
      params: {
        project_id: base.projectId,
        version_id: base.versionId,
        labels: ['sofa', 'window'],
      },
    });
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    const [r] = await temp.sql<
      {
        output: {
          segments: {
            label: string;
            file_id: string;
            bounds: unknown;
            hit_grid: { cols: number };
          }[];
        };
      }[]
    >`
      SELECT output FROM ai_runs WHERE id = ${runId}`;
    expect(r!.output.segments.map((s) => s.label)).toEqual(['sofa', 'window']);
    expect(r!.output.segments[0]!.hit_grid.cols).toBe(96);
    const files = await temp.sql<{ purpose: string; width: number }[]>`
      SELECT purpose, width FROM files WHERE id = ANY (${r!.output.segments.map((s) => s.file_id)}::uuid[])`;
    expect(files.every((f) => f.purpose === 'ai_mask' && f.width === W)).toBe(true);

    // An edit can use a segment part (tap-to-select).
    const { editId, runId: er } = await edit(base, {
      selection: { kind: 'segment', segment_run_id: runId, label: 'sofa' },
    });
    expect((await runAiJob(deps(), er)).status).toBe('done');
    const [e] = await temp.sql<
      { status: string }[]
    >`SELECT status FROM workspace_edits WHERE id = ${editId}`;
    expect(e!.status).toBe('done');
  });
});

describe('J-31 keeps masks (acceptance 10)', () => {
  it('an ai_mask referenced by an edit older than the input window is not marked deleted', async () => {
    const base = await photoVersion();
    const { editId, runId } = await edit(base);
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    const [e] = await temp.sql<
      { mask_file_id: string }[]
    >`SELECT mask_file_id FROM workspace_edits WHERE id = ${editId}`;
    await temp.sql`UPDATE files SET created_at = now() - interval '60 days' WHERE id = ${e!.mask_file_id}`;
    await setting(temp.sql, 'ai.retention_days', { input_days: 7, unkept_output_days: 30 });
    await runAiRetention(temp.sql);
    await runAiRetention(temp.sql, { runId });
    const [f] = await temp.sql<
      { deleted: boolean }[]
    >`SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${e!.mask_file_id}`;
    expect(f!.deleted).toBe(false);
  });
});
