import { createHash, randomUUID } from 'node:crypto';
import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompositeError, compositeOutput } from '../src/ai/composite';
import {
  decodeMask,
  fitMask,
  MaskError,
  maskProblem,
  padForOutpaint,
  portMaskPng,
  rawRgb,
} from '../src/ai/mask';
import { runAiReaper } from '../src/ai/reaper';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { processFile } from '../src/media/process-file';
import { MemoryStorage, newRun, newUser, setting } from './ard-helpers';

/**
 * G-11: the image engine on the fake adapter with an in-memory store. The fake repaints the whole
 * picture (its "leak" colour outside the mask), so the composite test is meaningful: only the masked
 * region may change, `outside_changed_px` is 0, and the original's bytes never change.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const W = 320;
const H = 240;

/** The fake reads signed links back from the in-memory store (`https://storage.test/<key>?sig=n`). */
const reader = (url: string) => {
  const key = decodeURIComponent(new URL(url).pathname.slice(1));
  const v = storage.objects.get(key);
  return v ? Promise.resolve(new Uint8Array(v)) : Promise.reject(new Error('missing'));
};
const deps = (extra: Partial<RunDeps> = {}): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry: new AiRegistry([new FakeAdapter(reader)]),
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
  ...extra,
});

async function gradientPng(w = W, h = H): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      raw[i] = Math.round((x * 255) / w);
      raw[i + 1] = Math.round((y * 255) / h);
      raw[i + 2] = 128;
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
}

/** A mask PNG, white on the left `share` of the width. */
async function leftMask(share: number, w = W, h = H): Promise<Buffer> {
  const raw = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * w + x] = x < w * share ? 255 : 0;
  return sharp(raw, { raw: { width: w, height: h, channels: 1 } })
    .png()
    .toBuffer();
}

/** A clean picture file whose display key holds `bytes` in the store. */
async function pictureFile(bytes: Buffer, purpose = 'ai_input'): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.png`;
  storage.objects.set(key, bytes);
  const meta = await sharp(bytes).metadata();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/png', ${bytes.length}, ${meta.width}, ${meta.height},
            ${createHash('sha256').update(bytes).digest('hex')}, ${JSON.stringify({ display: key })}::jsonb, 'clean', 'pending', true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function maskFile(bytes: Buffer): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/mask.png`;
  storage.objects.set(key, bytes);
  const meta = await sharp(bytes).metadata();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_mask', 'private', ${key}, 'image/png', ${bytes.length}, ${meta.width}, ${meta.height},
            ${createHash('sha256').update(bytes).digest('hex')}, 'clean', 'pending', true, now(), 'user_upload')`;
  return id;
}

const routes = (caps: string[]) =>
  setting(
    temp.sql,
    'ai.routes',
    Object.fromEntries(
      caps.map((c) => [c, { primary: 'fake', model_id: 'fake-image-1', region: 'local' }]),
    ),
  );

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800011001');
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await routes([
    'room_edit',
    'image_generate',
    'image_outpaint',
    'image_enhance',
    'image_upscale',
    'room_redesign',
  ]);
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(() => {
  storage = new MemoryStorage();
  resetFakeFailures();
  log.warn.mockClear();
});

describe('mask conversion (golden values)', () => {
  it('thresholds a stored mask to 0/255 and refuses empty and full masks', async () => {
    const m = await decodeMask(await leftMask(0.5));
    expect(new Set(m.data)).toEqual(new Set([0, 255]));
    expect(maskProblem(m)).toBeNull();
    expect(maskProblem(await decodeMask(await leftMask(0)))).toBe('MASK_EMPTY');
    expect(maskProblem(await decodeMask(await leftMask(1)))).toBe('MASK_FULL');
  });

  it('the port mask is RGBA: RGB from the base, alpha 0 where the stored mask is white', async () => {
    const base = await rawRgb(await gradientPng());
    const mask = await decodeMask(await leftMask(0.5));
    const port = await sharp(await portMaskPng(base.data, mask))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(port.info.channels).toBe(4);
    const at = (x: number, y: number) => (y * W + x) * 4;
    expect(port.data[at(10, 10) + 3]).toBe(0);
    expect(port.data[at(300, 10) + 3]).toBe(255);
    expect([...port.data.subarray(at(300, 10), at(300, 10) + 3)]).toEqual([
      ...base.data.subarray((10 * W + 300) * 3, (10 * W + 300) * 3 + 3),
    ]);
  });

  it('scales a mask drawn on a smaller copy (nearest neighbour, note) and refuses another shape', async () => {
    const small = await decodeMask(await leftMask(0.5, 160, 120));
    const fitted = await fitMask(small, W, H);
    expect(fitted.notes).toEqual(['mask_scaled']);
    expect(new Set(fitted.mask.data)).toEqual(new Set([0, 255]));
    await expect(
      fitMask(await decodeMask(await leftMask(0.5, 200, 200)), W, H),
    ).rejects.toBeInstanceOf(MaskError);
  });

  it('pads for outpaint and marks only the new area', async () => {
    const base = await rawRgb(await gradientPng());
    const { padded, mask } = padForOutpaint(base, 16 / 9);
    expect(padded.width).toBe(427);
    expect(padded.height).toBe(240);
    expect(mask.data[0]).toBe(255);
    expect(mask.data[120 * 427 + 213]).toBe(0);
  });
});

describe('composite (D-ARD-10)', () => {
  it('a provider that repaints everything changes only the masked region', async () => {
    const base = await rawRgb(await gradientPng());
    const mask = await decodeMask(await leftMask(0.5));
    const red = await sharp({
      create: { width: W, height: H, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const c = await compositeOutput({
      base,
      output: red,
      mask,
      featherPx: 4,
      aspectTolerance: 0.02,
    });
    expect(c.outside_changed_px).toBe(0);
    const out = await rawRgb(c.png);
    const px = (d: Uint8Array, x: number, y: number) => [
      ...d.subarray((y * W + x) * 3, (y * W + x) * 3 + 3),
    ];
    expect(px(out.data, 20, 20)).toEqual([255, 0, 0]);
    for (const [x, y] of [
      [200, 10],
      [319, 239],
      [161, 120],
    ])
      expect(px(out.data, x!, y!)).toEqual(px(base.data, x!, y!));
    expect(c.structure_overlap).toBeGreaterThanOrEqual(0);
  });

  it('resizes an output of the same shape (note) and refuses another shape', async () => {
    const base = await rawRgb(await gradientPng());
    const mask = await decodeMask(await leftMask(0.5));
    const big = await sharp({
      create: { width: 640, height: 480, channels: 3, background: '#00ff00' },
    })
      .png()
      .toBuffer();
    expect(
      (await compositeOutput({ base, output: big, mask, featherPx: 0, aspectTolerance: 0.02 }))
        .notes,
    ).toEqual(['output_resized:320x240']);
    const square = await sharp({
      create: { width: 300, height: 300, channels: 3, background: '#00ff00' },
    })
      .png()
      .toBuffer();
    await expect(
      compositeOutput({ base, output: square, mask, featherPx: 0, aspectTolerance: 0.02 }),
    ).rejects.toBeInstanceOf(CompositeError);
  });
});

/** A workspace design project with an original version on `bytes`. */
async function workspaceVersion(bytes: Buffer) {
  const file = await pictureFile(bytes);
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${owner}, 'Bedroom', 'bedroom') RETURNING id`;
  const [v] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p!.id}, ${owner}, 1, 'original', ${file}, ${file}, false) RETURNING id`;
  return { project: p!.id, version: v!.id, file };
}

describe('J-30 room_edit', () => {
  it('changes only the masked region, makes an ai_edit version, follows the edit and links the spine project', async () => {
    const baseBytes = await gradientPng();
    const ws = await workspaceVersion(baseBytes);
    const originalSha = createHash('sha256')
      .update(storage.objects.get(`files/${ws.file}/display.png`)!)
      .digest('hex');
    const mask = await maskFile(await leftMask(0.25));
    const [home] = await temp.sql<
      { id: string }[]
    >`INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Flat') RETURNING id`;
    const [edit] = await temp.sql<{ id: string }[]>`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, mask_file_id, kind, scope, instruction)
      VALUES (${ws.project}, ${owner}, ${ws.version}, ${mask}, 'material', 'local', 'Teak wardrobe') RETURNING id`;
    const run = await newRun(temp.sql, owner, 'room_edit', {
      inputs: [ws.file],
      params: {
        engine: 'g11',
        instruction: 'Teak wardrobe',
        edit_id: edit!.id,
        base_version_id: ws.version,
        kind: 'material',
        scope: 'local',
        concepts: 1,
      },
    });
    await temp.sql`UPDATE ai_runs SET mask_file_id = ${mask}, project_id = ${home!.id}, negative_prompt = 'no clutter' WHERE id = ${run}`;
    await temp.sql`UPDATE workspace_edits SET run_id = ${run} WHERE id = ${edit!.id}`;

    expect(await runAiJob(deps(), run)).toMatchObject({ status: 'done' });
    const [o] = await temp.sql<
      {
        id: string;
        checks: { outside_changed_px: number; structure_overlap: number };
        master_file_id: string;
      }[]
    >`
      SELECT id, checks, master_file_id FROM ai_run_outputs WHERE run_id = ${run}`;
    expect(o!.checks.outside_changed_px).toBe(0);
    // The stored master: right three quarters equal the base pixel for pixel.
    const [m] = await temp.sql<
      { storage_key: string }[]
    >`SELECT storage_key FROM files WHERE id = ${o!.master_file_id}`;
    const master = await rawRgb(storage.objects.get(m!.storage_key)!);
    const base = await rawRgb(baseBytes);
    for (const [x, y] of [
      [100, 5],
      [319, 239],
      [200, 120],
    ]) {
      const i = (y! * W + x!) * 3;
      expect([...master.data.subarray(i, i + 3)]).toEqual([...base.data.subarray(i, i + 3)]);
    }
    // The original's bytes are unchanged.
    expect(
      createHash('sha256')
        .update(storage.objects.get(`files/${ws.file}/display.png`)!)
        .digest('hex'),
    ).toBe(originalSha);
    const [e] = await temp.sql<
      { status: string; result_version_id: string }[]
    >`SELECT status, result_version_id FROM workspace_edits WHERE id = ${edit!.id}`;
    expect(e!.status).toBe('done');
    const [v] = await temp.sql<{ kind: string; number: number; source_version_id: string }[]>`
      SELECT kind, number, source_version_id FROM redesign_versions WHERE id = ${e!.result_version_id}`;
    expect(v).toEqual({ kind: 'ai_edit', number: 2, source_version_id: ws.version });
    const [a] = await temp.sql<{ kind: string; provenance: { ai_run_id: string } }[]>`
      SELECT kind, provenance FROM project_assets WHERE project_id = ${home!.id}`;
    expect(a).toMatchObject({ kind: 'redesign_version', provenance: { ai_run_id: run } });
    const [r] = await temp.sql<
      { output: { notes: string[] } }[]
    >`SELECT output FROM ai_runs WHERE id = ${run}`;
    expect(r!.output.notes).toContain('negative_folded');
    // Port objects are gone when the run ends.
    expect([...storage.objects.keys()].some((k) => k.startsWith(`ai-port/${run}`))).toBe(false);
  });

  it('a mask the edit cannot use fails the run and the edit', async () => {
    const ws = await workspaceVersion(await gradientPng());
    const mask = await maskFile(await leftMask(0.5, 200, 200));
    const [edit] = await temp.sql<{ id: string }[]>`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, mask_file_id, kind, scope, instruction)
      VALUES (${ws.project}, ${owner}, ${ws.version}, ${mask}, 'colour', 'local', 'Blue') RETURNING id`;
    const run = await newRun(temp.sql, owner, 'room_edit', {
      inputs: [ws.file],
      params: {
        engine: 'g11',
        instruction: 'Blue',
        edit_id: edit!.id,
        base_version_id: ws.version,
        kind: 'colour',
        scope: 'local',
        concepts: 1,
      },
    });
    await temp.sql`UPDATE ai_runs SET mask_file_id = ${mask} WHERE id = ${run}`;
    expect(await runAiJob(deps(), run)).toMatchObject({
      status: 'failed',
      error_code: 'INPUT_REJECTED',
    });
    const [e] = await temp.sql<
      { status: string; failure_code: string }[]
    >`SELECT status, failure_code FROM workspace_edits WHERE id = ${edit!.id}`;
    expect(e).toEqual({ status: 'failed', failure_code: 'INPUT_REJECTED' });
  });
});

describe('J-30 the other capabilities', () => {
  it('outpaint widens to the asked shape and keeps the original area', async () => {
    const out = await pictureFile(await gradientPng());
    const run = await newRun(temp.sql, owner, 'image_outpaint', {
      inputs: [out],
      params: { instruction: '', target_aspect: '16:9', concepts: 1 },
    });
    expect(await runAiJob(deps(), run)).toMatchObject({ status: 'done' });
    const [o] = await temp.sql<
      { checks: { outside_changed_px: number }; width: number; height: number }[]
    >`
      SELECT o.checks, f.width, f.height FROM ai_run_outputs o JOIN files f ON f.id = o.master_file_id WHERE o.run_id = ${run}`;
    expect(o!.checks.outside_changed_px).toBe(0);
    expect([o!.width, o!.height]).toEqual([427, 240]);
  });

  it('upscale is the fixed tier: twice the size, no AI mark, labelled', async () => {
    const out = await pictureFile(await gradientPng());
    const run = await newRun(temp.sql, owner, 'image_upscale', {
      inputs: [out],
      params: { factor: 2, concepts: 1 },
    });
    expect(await runAiJob(deps({ registry: new AiRegistry([]) }), run)).toMatchObject({
      status: 'done',
    });
    const [r] = await temp.sql<
      { provider: string; output: { labels: string[] } }[]
    >`SELECT provider, output FROM ai_runs WHERE id = ${run}`;
    expect(r).toMatchObject({ provider: 'fixed', output: { labels: ['enlarged_no_detail'] } });
    const [o] = await temp.sql<{ width: number; height: number }[]>`
      SELECT f.width, f.height FROM ai_run_outputs o JOIN files f ON f.id = o.master_file_id WHERE o.run_id = ${run}`;
    expect([o!.width, o!.height]).toEqual([640, 480]);
  });

  it('enhance basic needs no provider and says "Adjusted, no AI"; enhance ai is an edit call', async () => {
    const out = await pictureFile(await gradientPng());
    const basic = await newRun(temp.sql, owner, 'image_enhance', {
      inputs: [out],
      params: { tier: 'basic', concepts: 1 },
    });
    expect(await runAiJob(deps({ registry: new AiRegistry([]) }), basic)).toMatchObject({
      status: 'done',
    });
    const [b] = await temp.sql<
      { output: { labels: string[] } }[]
    >`SELECT output FROM ai_runs WHERE id = ${basic}`;
    expect(b!.output.labels).toEqual(['adjusted_no_ai']);
    const ai = await newRun(temp.sql, owner, 'image_enhance', {
      inputs: [out],
      params: { tier: 'ai', concepts: 1 },
    });
    expect(await runAiJob(deps(), ai)).toMatchObject({ status: 'done' });
    const [a] = await temp.sql<
      { provider: string; output: { labels: string[] } }[]
    >`SELECT provider, output FROM ai_runs WHERE id = ${ai}`;
    expect(a).toMatchObject({ provider: 'fake', output: { labels: ['made_with_ai'] } });
  });

  it('text to image stores each concept with no source picture', async () => {
    const run = await newRun(temp.sql, owner, 'image_generate', {
      params: { instruction: 'A sage kitchen', concepts: 2, aspect: '3:2' },
    });
    const res = await runAiJob(deps(), run);
    const ev =
      await temp.sql`SELECT step, outcome, detail FROM ai_run_events WHERE run_id = ${run}`;
    expect({ res, steps: ev.length > 0 }).toEqual({ res: { status: 'done' }, steps: true });
    const outs = await temp.sql<{ source_file_id: string | null }[]>`
      SELECT f.source_file_id FROM ai_run_outputs o JOIN files f ON f.id = o.file_id WHERE o.run_id = ${run}`;
    expect(outs.map((o) => o.source_file_id)).toEqual([null, null]);
  });

  it('an adapter without text to image ends the run "not set up" (NO_ADAPTER)', async () => {
    const run = await newRun(temp.sql, owner, 'image_generate', {
      params: { instruction: 'A hall', concepts: 1 },
    });
    const noGenerate = new FakeAdapter(reader);
    Object.defineProperty(noGenerate, 'features', {
      value: { ...noGenerate.features, ops: ['editImage'] },
    });
    expect(await runAiJob(deps({ registry: new AiRegistry([noGenerate]) }), run)).toMatchObject({
      status: 'failed',
      error_code: 'NO_ADAPTER',
    });
  });
});

describe('reaper per capability (TD-17)', () => {
  it('ends an upscale run past its own window and leaves a redesign inside the default one', async () => {
    await setting(temp.sql, 'ai.reaper', {
      stale_minutes: 15,
      per_capability: { image_upscale: 5 },
    });
    const up = await newRun(temp.sql, owner, 'image_upscale', {
      status: 'running',
      startedAt: new Date(),
      updatedMinutesAgo: 6,
    });
    const red = await newRun(temp.sql, owner, 'room_redesign', {
      status: 'running',
      startedAt: new Date(),
      updatedMinutesAgo: 6,
    });
    await runAiReaper(temp.sql, { getJob: () => Promise.resolve(undefined) });
    const rows = await temp.sql<
      { id: string; status: string }[]
    >`SELECT id, status::text FROM ai_runs WHERE id IN (${up}, ${red})`;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      [up]: 'failed',
      [red]: 'running',
    });
    await temp.sql`UPDATE ai_runs SET status = 'failed' WHERE id = ${red}`;
  });
});

describe('mask uploads (J-12) and the J-15 guard', () => {
  async function upload(bytes: Buffer) {
    const id = randomUUID();
    storage.objects.set(`incoming/${id}`, bytes);
    await temp.sql`
      INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256, upload_completed_at)
      VALUES (${id}, ${owner}, 'ai_mask', 'private', ${`incoming/${id}`}, 'image/png', ${bytes.length},
              ${createHash('sha256').update(bytes).digest('hex')}, now())`;
    return id;
  }

  it('keeps a mask as 0/255 PNG, refuses an empty one with its reason, and a run that uses it keeps it', async () => {
    const good = await upload(await leftMask(0.3));
    expect(
      await processFile({ sql: temp.sql, storage: storage.asStorage(), log } as never, good),
    ).toMatchObject({ result: 'processed' });
    const [g] = await temp.sql<{ scan_status: string; storage_key: string; width: number }[]>`
      SELECT scan_status::text, storage_key, width FROM files WHERE id = ${good}`;
    expect(g).toMatchObject({
      scan_status: 'clean',
      storage_key: `files/${good}/mask.png`,
      width: W,
    });
    const empty = await upload(await leftMask(0));
    expect(
      await processFile({ sql: temp.sql, storage: storage.asStorage(), log } as never, empty),
    ).toMatchObject({ result: 'blocked', reason: 'mask_empty' });
    const [e] = await temp.sql<
      { refused: string }[]
    >`SELECT variants_meta ->> 'mask_refused' AS refused FROM files WHERE id = ${empty}`;
    expect(e!.refused).toBe('MASK_EMPTY');

    const owned = async () =>
      (await temp.sql<{ v: boolean }[]>`SELECT ai_file_is_owned_by_project(${good}) AS v`)[0]!.v;
    expect(await owned()).toBe(false);
    const run = await newRun(temp.sql, owner, 'room_edit', { status: 'failed' });
    await temp.sql`UPDATE ai_runs SET mask_file_id = ${good} WHERE id = ${run}`;
    expect(await owned()).toBe(true);
    await temp.sql`UPDATE ai_runs SET deleted_at = now() WHERE id = ${run}`;
    expect(await owned()).toBe(false);
  });
});
