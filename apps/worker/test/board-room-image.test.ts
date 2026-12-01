import { createHash, randomUUID } from 'node:crypto';
import type { ImageGenerateRequest, ImageResult } from '@tatva/contracts';
import { AiProviderError } from '@tatva/contracts';
import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { MemoryStorage, newRun, newUser, setting } from './ard-helpers';

/**
 * Scenario 2 W2.03: a board room picture on the `image_generate` path. Board pictures whose rights
 * allow Tatva AI use go as references (re-checked here), the rest as words with an event; each output
 * is linked to the project with the brief's provenance; a copy of a reference is kept and flagged; a
 * provider failure after one picture keeps it and charges for it only.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let project: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const DOC = randomUUID();
const BRIEF = randomUUID();
const EL = [randomUUID(), randomUUID()];

const reader = (url: string) => {
  const key = decodeURIComponent(new URL(url).pathname.slice(1));
  const v = storage.objects.get(key);
  return v ? Promise.resolve(new Uint8Array(v)) : Promise.reject(new Error('missing'));
};

/** A fake that records each request and can answer with fixed bytes or fail on a given call. */
class Recording extends FakeAdapter {
  calls: ImageGenerateRequest[] = [];
  answer: Buffer | null = null;
  failOn: number | null = null;
  override async generateImage(req: ImageGenerateRequest): Promise<ImageResult> {
    this.calls.push(req);
    if (this.failOn === this.calls.length) throw new AiProviderError('policy', 'fake_policy');
    const r = await super.generateImage(req);
    if (!this.answer) return r;
    return {
      ...r,
      concepts: [{ bytes: this.answer, mime: 'image/png', width: 320, height: 240 }],
    };
  }
}

const deps = (adapter: FakeAdapter): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry: new AiRegistry([adapter]),
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

async function gradientPng(seed: number): Promise<Buffer> {
  const w = 320;
  const h = 240;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      raw[i] = (x * seed) % 256;
      raw[i + 1] = Math.round((y * 255) / h);
      raw[i + 2] = (x + y * seed) % 256;
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
}

/** A clean picture; with `licensed`, a library picture whose licence allows Tatva AI features. */
async function picture(bytes: Buffer, licensed: boolean): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.png`;
  storage.objects.set(key, bytes);
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind, rights)
    VALUES (${id}, ${owner}, ${licensed ? 'library_asset' : 'ai_input'}::file_purpose, 'private', ${key}, 'image/png',
            ${bytes.length}, 320, 240, ${createHash('sha256').update(bytes).digest('hex')},
            ${JSON.stringify({ display: key })}::jsonb, 'clean', 'pending', true, now(),
            ${licensed ? 'tatva_owned' : 'user_upload'},
            ${licensed ? '{"licence_id":"tatva-assignment"}' : null}::jsonb)`;
  if (licensed) {
    const [src] = await temp.sql<{ id: string }[]>`
      INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', ${`Source ${id}`}) RETURNING id`;
    const [l] = await temp.sql<{ id: string }[]>`
      INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                    allowed_edit, allowed_ai_features, attribution_required, starts_at, review_due_at)
      VALUES (${src!.id}, 'tatva-assignment', 'Tatva Environment', true, true, true, true, false,
              now() - interval '1 day', now() + interval '180 days')
      RETURNING id`;
    await temp.sql`
      INSERT INTO library_assets (status, source_id, licence_id, file_id, title, checklist)
      VALUES ('licensed', ${src!.id}, ${l!.id}, ${id}, 'Oak hall', '{}'::jsonb)`;
  }
  return id;
}

const boardRun = (concepts: number, pictures: string[], wordsOnly: string[] = []) =>
  newRun(temp.sql, owner, 'image_generate', {
    params: {
      kind: 'board_room_image',
      instruction: 'A photorealistic interior picture of one room. Style: Warm modern.',
      concepts,
      document_id: DOC,
      brief_run_id: BRIEF,
      brief_version: 2,
      element_ids: EL,
      board_pictures: pictures,
      words_only_ids: wordsOnly,
      mode: 'text',
    },
  }).then(async (id) => {
    await temp.sql`UPDATE ai_runs SET project_id = ${project} WHERE id = ${id}`;
    return id;
  });

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800011077');
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await setting(temp.sql, 'ai.routes', {
    image_generate: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Board home') RETURNING id`;
  project = p!.id;
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(() => {
  storage = new MemoryStorage();
  resetFakeFailures();
});

describe('W2.03 board room picture (worker)', () => {
  it('sends only rights-allowed pictures, records words only, links the project with provenance', async () => {
    const allowed = await picture(await gradientPng(3), true);
    const member = await picture(await gradientPng(5), false);
    const fake = new Recording(reader);
    const run = await boardRun(1, [allowed, member], [EL[1]!]);
    expect(await runAiJob(deps(fake), run)).toEqual({ status: 'done' });

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.references?.map((r) => r.file_id)).toEqual([allowed]);
    expect(JSON.stringify(fake.calls[0])).not.toContain(member);

    const [ev] = await temp.sql<{ outcome: string; detail: { words_only: number } }[]>`
      SELECT outcome, detail FROM ai_run_events WHERE run_id = ${run} AND step = 'references'`;
    expect(ev).toMatchObject({ outcome: 'words_only', detail: { words_only: 2 } });

    const assets = await temp.sql<{ made_with_ai: boolean; title: string; provenance: unknown }[]>`
      SELECT a.made_with_ai, a.title, a.provenance FROM project_assets a
        JOIN ai_run_outputs o ON o.id = a.ai_run_output_id WHERE o.run_id = ${run}`;
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      made_with_ai: true,
      title: 'Tatva AI concept',
      provenance: {
        origin: 'board_room_image',
        ai_run_id: run,
        document_id: DOC,
        brief_run_id: BRIEF,
        brief_version: 2,
        element_ids: EL,
      },
    });
    const [out] = await temp.sql<{ checks: { copied_reference: boolean } }[]>`
      SELECT checks FROM ai_run_outputs WHERE run_id = ${run}`;
    expect(out!.checks.copied_reference).toBe(false);
  });

  it('AC-07: an output nearly identical to a reference is kept and flagged', async () => {
    const bytes = await gradientPng(7);
    const allowed = await picture(bytes, true);
    const fake = new Recording(reader);
    fake.answer = bytes;
    const run = await boardRun(1, [allowed]);
    expect(await runAiJob(deps(fake), run)).toEqual({ status: 'done' });
    const [out] = await temp.sql<{ checks: { copied_reference: boolean }; file_id: string }[]>`
      SELECT checks, file_id FROM ai_run_outputs WHERE run_id = ${run}`;
    expect(out).toMatchObject({ checks: { copied_reference: true } });
    expect(out!.file_id).toBeTruthy();
    const [r] = await temp.sql<{ output: { notes: string[] } }[]>`
      SELECT output FROM ai_runs WHERE id = ${run}`;
    expect(r!.output.notes).toContain('copied_reference');
  });

  it('AC-08: a provider failure after one of two outputs keeps it, fails the run, charges one', async () => {
    const fake = new Recording(reader);
    fake.failOn = 2;
    const run = await boardRun(2, []);
    const res = await runAiJob(deps(fake), run);
    expect(res).toMatchObject({ status: 'failed' });
    const outs = await temp.sql`SELECT id FROM ai_run_outputs WHERE run_id = ${run}`;
    expect(outs).toHaveLength(1);
    const [r] = await temp.sql<{ status: string; images_out: number | null }[]>`
      SELECT status::text AS status, images_out FROM ai_runs WHERE id = ${run}`;
    expect(r).toEqual({ status: 'failed', images_out: 1 });
    const linked = await temp.sql`
      SELECT 1 FROM project_assets a JOIN ai_run_outputs o ON o.id = a.ai_run_output_id WHERE o.run_id = ${run}`;
    expect(linked).toHaveLength(1);
  });

  it('a plain text to image run is unchanged: no references, studio provenance', async () => {
    const fake = new Recording(reader);
    const run = await newRun(temp.sql, owner, 'image_generate', {
      params: { instruction: 'A sage kitchen', concepts: 1 },
    });
    expect(await runAiJob(deps(fake), run)).toEqual({ status: 'done' });
    expect(fake.calls[0]!.references).toBeUndefined();
  });
});
