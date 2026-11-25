import { createHash, randomUUID } from 'node:crypto';
import { AiRegistry, FAKE_OUTPUTS, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import {
  AiProviderError,
  ClientUpdateDraft,
  DesignBrief,
  Moodboard,
  ProBriefDraft,
  QuotationDraft,
  RoomAnalysis,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageResult,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiRetention } from '../src/ai/retention';
import { BACKOFF_MS, runAiJob } from '../src/ai/run';
import { runTagSuggest } from '../src/ai/tag-suggest';
import { runAiUsageReset } from '../src/ai/usage-reset';
import { runDeletion } from '../src/jobs/deletion';
import { aiXmp, tagGeometry } from '../src/media/ai-tag';

/** MB-8 worker parts (prompt 09 section 12) with the fake adapter only (D-MB8-01). */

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
const sleeps: number[] = [];
const sleep = (ms: number) => {
  sleeps.push(ms);
  return Promise.resolve();
};

/** A provider that is always down (for the failover rule). */
class DownAdapter implements AiProvider {
  readonly name = 'down';
  readonly safety = new FakeAdapter().safety;
  readonly features = new FakeAdapter().features;
  analyseImage(): Promise<StructuredResult> {
    return Promise.reject(new AiProviderError('unavailable'));
  }
  generateText(): Promise<StructuredResult> {
    return Promise.reject(new AiProviderError('unavailable'));
  }
  editImage(): Promise<ImageResult> {
    return Promise.reject(new AiProviderError('unavailable'));
  }
  estimate(_op: AiOperation, _r: StructuredRequest | ImageEditRequest): CostEstimate {
    return { paise: 0, basis: 'test' };
  }
  health() {
    return Promise.resolve({ ok: false, latency_ms: 0 });
  }
}

const registry = new AiRegistry([new FakeAdapter(), new DownAdapter()]);
const deps = (extra: Partial<Parameters<typeof runAiJob>[0]> = {}) => ({
  sql: temp.sql,
  storage,
  registry,
  log,
  sleep,
  allowTestHooks: true,
  ...extra,
});

async function setting(key: string, value: unknown) {
  await temp.sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

async function newRun(
  capability: string,
  params: Record<string, unknown> = {},
  inputs: string[] = [],
) {
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, consent_version, data_left_india)
    VALUES (${owner}, ${capability}::ai_capability, 'fake', 'fake-1', 'local', '0.0.0-skeleton', ${hash},
            ${`{${inputs.join(',')}}`}::uuid[], ${JSON.stringify(params)}::jsonb, 'ai-processing-0', false)
    RETURNING id`;
  return r!.id;
}

async function row(runId: string) {
  const [r] = await temp.sql<
    {
      status: string;
      error_code: string | null;
      attempt: number;
      provider: string;
      output: unknown;
      images_out: number;
      finished_at: unknown;
    }[]
  >`SELECT status::text, error_code, attempt, provider, output, images_out, finished_at FROM ai_runs WHERE id = ${runId}`;
  return r!;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000801', 'Priya', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  // One clean ai_input photo with a display variant in storage (what J-12 writes for AI-02, MB-9).
  const bytes = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#c8b9a6' },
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
            800, 600, ${sha}, ${JSON.stringify({ display: keys.variant(id, 'display') })}::jsonb, 'clean', 'pending', true, now())`;
  inputFile = id;
});

afterAll(async () => {
  await temp?.drop();
});

beforeEach(async () => {
  sleeps.length = 0;
  resetFakeFailures();
  await setting('ai.routes', {
    room_analysis: { primary: 'fake', model_id: 'fake-vision-1', region: 'local' },
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_brief: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
    moodboard: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  });
  await setting('ai.providers', { fake: { enabled: true }, down: { enabled: true } });
});

describe('J-30 lifecycle (21/04 section 6.1)', () => {
  it('a text run ends done with the fake output, provider recorded and usage counted at start', async () => {
    const runId = await newRun('design_brief', { user_text: 'A calm living room' });
    const out = await runAiJob(deps(), runId);
    expect(out.status).toBe('done');
    const r = await row(runId);
    expect(r).toMatchObject({ status: 'done', error_code: null, provider: 'fake', attempt: 1 });
    expect(JSON.stringify(r.output)).toContain('warm');
    const [u] = await temp.sql<
      { count: number }[]
    >`SELECT count FROM ai_usage WHERE user_id = ${owner} AND capability = 'design_brief'`;
    expect(Number(u!.count)).toBeGreaterThanOrEqual(1);
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'skipped' });
  });

  it('retries 429 with 5 s and 20 s waits, then succeeds on the third attempt', async () => {
    const runId = await newRun('design_brief', {
      user_text: 'retry',
      test: { fail: '429', fail_times: 2 },
    });
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    expect(sleeps).toEqual([BACKOFF_MS[0], BACKOFF_MS[1]]);
    expect((await row(runId)).attempt).toBe(3);
  });

  it('a policy block never retries', async () => {
    const runId = await newRun('design_brief', { user_text: 'policy', test: { fail: 'policy' } });
    const out = await runAiJob(deps(), runId);
    expect(out).toMatchObject({ status: 'blocked_policy', error_code: 'POLICY_BLOCKED' });
    expect((await row(runId)).attempt).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('a provider timeout fails the run as TIMED_OUT', async () => {
    const runId = await newRun('room_analysis', { user_text: 't', test: { fail: 'timeout' } }, [
      inputFile,
    ]);
    expect(await runAiJob(deps(), runId)).toMatchObject({
      status: 'failed',
      error_code: 'TIMED_OUT',
    });
  });

  it('fails over to the fallback only after the ladder on 5xx, and records the provider used', async () => {
    await setting('ai.routes', {
      design_brief: { primary: 'down', fallback: 'fake', model_id: 'fake-text-1', region: 'local' },
    });
    const runId = await newRun('design_brief', { user_text: 'failover' });
    expect((await runAiJob(deps(), runId)).status).toBe('done');
    expect(sleeps).toEqual([...BACKOFF_MS]);
    expect((await row(runId)).provider).toBe('fake');
  });

  it('an output with a price fails after one stricter regeneration (VALIDATION_REMOVED_CONTENT)', async () => {
    const runId = await newRun('design_brief', {
      user_text: '[[fake:output]]{"text":"This costs ₹5000"}',
    });
    expect(await runAiJob(deps(), runId)).toMatchObject({
      status: 'failed',
      error_code: 'VALIDATION_REMOVED_CONTENT',
    });
    expect((await row(runId)).attempt).toBe(2);
  });

  it('a missing route ends NO_ADAPTER; a cancelled queued run ends cancelled', async () => {
    await setting('ai.routes', {});
    const a = await newRun('moodboard');
    expect(await runAiJob(deps(), a)).toMatchObject({ status: 'failed', error_code: 'NO_ADAPTER' });
    const b = await newRun('moodboard');
    await temp.sql`UPDATE ai_runs SET cancel_requested_at = now() WHERE id = ${b}`;
    expect(await runAiJob(deps(), b)).toMatchObject({
      status: 'cancelled',
      error_code: 'CANCELLED',
    });
  });
});

describe('ai_output files (AC-5)', () => {
  it('stores each concept as a private ai_output file with the burned-in tag, the XMP fields and traceability', async () => {
    const runId = await newRun('room_redesign', { concepts: 2, instruction: 'warm modern' }, [
      inputFile,
    ]);
    expect(await runAiJob(deps(), runId)).toMatchObject({ status: 'done' });
    const outs = await temp.sql<{ id: string; file_id: string; variant_index: number }[]>`
      SELECT id, file_id, variant_index FROM ai_run_outputs WHERE run_id = ${runId} ORDER BY variant_index`;
    expect(outs.map((o) => o.variant_index)).toEqual([0, 1]);
    const [f] = await temp.sql<
      {
        purpose: string;
        visibility: string;
        source_kind: string;
        derivation: string;
        source_file_id: string;
        size_bytes: number;
        variants: unknown;
      }[]
    >`
      SELECT purpose::text, visibility::text, source_kind, derivation, source_file_id, size_bytes, variants FROM files WHERE id = ${outs[0]!.file_id}`;
    expect(f).toMatchObject({
      purpose: 'ai_output',
      visibility: 'private',
      source_kind: 'ai_output',
      derivation: 'ai_output',
      source_file_id: inputFile,
    });
    expect(Number(f!.size_bytes)).toBeLessThanOrEqual(1_572_864);
    const variants = (
      typeof f!.variants === 'string' ? JSON.parse(f!.variants) : f!.variants
    ) as Record<string, string>;
    const bytes = await storage.read(variants.display!, 20_000_000);
    expect(bytes.toString('latin1')).toContain(`tatva:ai_run_id="${runId}"`);
    expect(bytes.toString('latin1')).toContain('tatva:generator="Tatva AI"');
    const meta = await sharp(bytes).metadata();
    const g = tagGeometry(meta.width, meta.height);
    // sharp computes stats() on its input, so each region is cut to its own buffer first.
    const region = async (left: number, top: number) =>
      sharp(
        await sharp(bytes).extract({ left, top, width: g.width, height: g.height }).toBuffer(),
      ).stats();
    const tag = await region(g.left, g.top);
    const flat = await region(meta.width - g.width - 2, 2);
    // The chip holds a light fill and dark text on any base colour; the plain corner does not.
    for (const c of tag.channels.slice(0, 3)) expect(c.max - c.min).toBeGreaterThan(120);
    for (const c of flat.channels.slice(0, 3)) expect(c.max - c.min).toBeLessThan(12);
    expect((await row(runId)).images_out).toBe(2);
  });

  it('cancel between concepts keeps the finished concepts', async () => {
    const runId = await newRun('room_redesign', { concepts: 3, test: { latency_ms: 300 } }, [
      inputFile,
    ]);
    const running = runAiJob(deps(), runId);
    for (let i = 0; i < 100; i++) {
      const [c] = await temp.sql<
        { n: number }[]
      >`SELECT count(*)::int AS n FROM ai_run_outputs WHERE run_id = ${runId}`;
      if (c!.n >= 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await temp.sql`UPDATE ai_runs SET cancel_requested_at = now() WHERE id = ${runId}`;
    expect(await running).toMatchObject({ status: 'cancelled' });
    const [c] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM ai_run_outputs WHERE run_id = ${runId}`;
    expect(c!.n).toBeGreaterThanOrEqual(1);
    expect(c!.n).toBeLessThan(3);
  });

  it('the XMP builder escapes values', () => {
    expect(aiXmp({ runId: 'a"b', model: 'm', provider: 'p' })).toContain(
      'tatva:ai_run_id="a&#34;b"',
    );
  });
});

describe('J-31, J-32 and tag suggestions', () => {
  it('DELETE purges a run at once; the sweep purges unkept outputs and trims old history', async () => {
    const runId = await newRun('room_redesign', { concepts: 1 }, [inputFile]);
    await runAiJob(deps(), runId);
    const [o] = await temp.sql<
      { file_id: string }[]
    >`SELECT file_id FROM ai_run_outputs WHERE run_id = ${runId}`;
    await temp.sql`UPDATE ai_runs SET deleted_at = now() WHERE id = ${runId}`;
    const now = await runAiRetention(temp.sql, { runId });
    expect(now.outputs).toBeGreaterThanOrEqual(1);
    const [f] = await temp.sql<
      { deleted_at: unknown }[]
    >`SELECT deleted_at FROM files WHERE id = ${o!.file_id}`;
    expect(f!.deleted_at).not.toBeNull();

    const keep = await newRun('room_redesign', { concepts: 1 }, [inputFile]);
    await runAiJob(deps(), keep);
    await temp.sql`UPDATE ai_run_outputs SET created_at = now() - interval '40 days' WHERE run_id = ${keep}`;
    await temp.sql`UPDATE ai_runs SET created_at = now() - interval '400 days' WHERE id = ${keep}`;
    const swept = await runAiRetention(temp.sql);
    expect(swept.outputs).toBeGreaterThanOrEqual(1);
    expect(swept.historyTrimmed).toBeGreaterThanOrEqual(1);
    const [k] = await temp.sql<
      { output: unknown }[]
    >`SELECT output FROM ai_runs WHERE id = ${keep}`;
    expect(k!.output).toBeNull();
  });

  it('J-32 removes usage rows of ended periods only', async () => {
    await temp.sql`DELETE FROM ai_usage`;
    await temp.sql`INSERT INTO ai_usage (user_id, capability, period_start, count) VALUES
                     (${owner}, 'moodboard', current_date - 40, 2), (${owner}, 'moodboard', current_date, 1)`;
    expect(await runAiUsageReset(temp.sql)).toEqual({ removed: 1 });
  });

  it('tag suggestions are off by default; when on they write file_features only, never file_tags', async () => {
    expect(await runTagSuggest({ sql: temp.sql, storage, registry }, inputFile)).toEqual({
      skipped: 'disabled',
    });
    await setting('ai.tagging', { enabled: true, confidence_floor: 0.7 });
    expect(await runTagSuggest({ sql: temp.sql, storage, registry }, inputFile)).toEqual({
      written: true,
    });
    const [ff] = await temp.sql<{ tagger_prompt_version: string }[]>`
      SELECT tagger_prompt_version FROM file_features WHERE file_id = ${inputFile}`;
    expect(ff!.tagger_prompt_version).toBe('tags/0.0.0-skeleton');
    const [t] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM file_tags WHERE file_id = ${inputFile}`;
    expect(t!.n).toBe(0);
    await setting('ai.tagging', { enabled: false, confidence_floor: 0.7 });
  });
});

describe('TB-2 room analysis on J-30 (TB2.3, D-TB-14)', () => {
  const analysisRun = async (output?: unknown) => {
    const runId = await newRun(
      'room_analysis',
      output === undefined ? {} : { user_text: `[[fake:output]]${JSON.stringify(output)}` },
      [inputFile],
    );
    // The seed 020 prompt row carries the RoomAnalysis schema; the run names it by version.
    await temp.sql`UPDATE ai_runs SET prompt_version = 'p1' WHERE id = ${runId}`;
    return runId;
  };
  const base = FAKE_OUTPUTS.room_analysis as Record<string, unknown>;

  it('ends done with a RoomAnalysis output on the fake, checked against the stored schema', async () => {
    const runId = await analysisRun();
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    const r = await row(runId);
    expect(r).toMatchObject({ provider: 'fake', attempt: 1 });
    expect(RoomAnalysis.parse(r.output)).toEqual(base);
  });

  it.each(['A 3 m sofa', 'About 10 ft long', 'Roughly 120 sq ft', 'A 2400 mm wall'])(
    'a measurement in a note ends blocked_policy with no regeneration: %s',
    async (note) => {
      const runId = await analysisRun({ ...base, notes: [note] });
      expect(await runAiJob(deps(), runId)).toEqual({
        status: 'blocked_policy',
        error_code: 'POLICY_BLOCKED',
      });
      const r = await row(runId);
      expect(r.attempt).toBe(1);
      // ARD 03C: a blocked run with nothing stored gives its use back and keeps only that marker;
      // the blocked answer itself is never stored.
      expect(r.output).toEqual({ usage_returned: true });
      // ARD 12: the block event names the rule (path and rule only, no member text).
      const [ev] = await temp.sql<{ detail: { hook?: { rule: string }[] } }[]>`
        SELECT detail FROM ai_run_events WHERE run_id = ${runId} AND outcome = 'POLICY_BLOCKED'`;
      expect(ev?.detail.hook?.map((i) => i.rule)).toContain('measurement');
      expect(JSON.stringify(ev?.detail)).not.toContain(note);
    },
  );

  it('a plain count passes; a schema failure still gets the one stricter regeneration', async () => {
    const ok = await analysisRun({ ...base, notes: ['2 windows on one wall'] });
    expect((await runAiJob(deps(), ok)).status).toBe('done');
    const bad = await analysisRun({ ...base, room_type: 'spaceship' });
    expect(await runAiJob(deps(), bad)).toEqual({ status: 'failed', error_code: 'EMPTY_OUTPUT' });
    expect((await row(bad)).attempt).toBe(2);
  });
});

describe('TB-3 design brief and moodboard on J-30 (TB3.2, TB3.3, D-TB-24, D-TB-33)', () => {
  const textRun = async (capability: string, params: Record<string, unknown>, output?: unknown) => {
    const runId = await newRun(capability, {
      ...params,
      ...(output === undefined
        ? { user_text: 'answers' }
        : { user_text: `[[fake:output]]${JSON.stringify(output)}` }),
    });
    // Seed 021 fills the p1 rows with the contract schemas; the run names p1.
    await temp.sql`UPDATE ai_runs SET prompt_version = 'p1' WHERE id = ${runId}`;
    return runId;
  };
  const brief = FAKE_OUTPUTS.design_brief as { sections: Record<string, unknown> };

  it('a brief ends done with the timeline answer copied in, whatever the model wrote', async () => {
    const runId = await textRun('design_brief', { expected_timeline: 'In 3 to 6 months' });
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    const out = DesignBrief.parse((await row(runId)).output);
    expect(out.sections.timeline).toBe('In 3 to 6 months');
    expect(out.sections.summary).toBe(brief.sections.summary);
  });

  it('a budget figure in a brief section ends blocked_policy with no regeneration', async () => {
    const runId = await textRun(
      'design_brief',
      { expected_timeline: 'Not stated' },
      { ...brief, sections: { ...brief.sections, needs: 'Keep it under 3 lakh.' } },
    );
    expect(await runAiJob(deps(), runId)).toEqual({
      status: 'blocked_policy',
      error_code: 'POLICY_BLOCKED',
    });
    expect((await row(runId)).attempt).toBe(1);
  });

  it('a moodboard ends done; a slug outside the allowed vocabulary ends blocked_policy', async () => {
    const allowed = {
      material: ['oak', 'cane', 'brass'],
      furniture: ['sofa', 'armchair', 'coffee-table'],
    };
    const ok = await textRun('moodboard', { allowed_slugs: allowed });
    expect(await runAiJob(deps(), ok)).toEqual({ status: 'done' });
    expect(Moodboard.parse((await row(ok)).output).materials).toEqual(['oak', 'cane', 'brass']);
    const board = FAKE_OUTPUTS.moodboard as Record<string, unknown>;
    const bad = await textRun(
      'moodboard',
      { allowed_slugs: allowed },
      { ...board, materials: ['oak', 'gold-leaf'] },
    );
    expect((await runAiJob(deps(), bad)).status).toBe('blocked_policy');
  });
});

describe('TB-11 professional tools on J-30 (TB11.1, D-TB-102)', () => {
  const proRun = async (capability: string, text: string, sourceFigures: string[] = []) => {
    const runId = await newRun(capability, { user_text: text, source_figures: sourceFigures });
    // Seed 029 fills the p1 rows with the contract schemas; the run names p1.
    await temp.sql`UPDATE ai_runs SET prompt_version = 'p1' WHERE id = ${runId}`;
    return runId;
  };
  beforeEach(async () => {
    await setting('ai.routes', {
      pro_brief: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
      boq_draft: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
      client_update: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
    });
  });

  it('a client brief ends done with the budget left to the professional', async () => {
    const runId = await proRun(
      'pro_brief',
      'Tool: client_brief\nClient: Arjun Mehta\nNotes:\nArjun wants tall storage in the kitchen.',
    );
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    const out = ProBriefDraft.parse((await row(runId)).output);
    expect(out.sections.rooms).toEqual(['Kitchen']);
    expect(out.sections.budget_as_stated).toBe('');
    expect(out.flags.figures_removed).toBe(false);
  });

  it('a quotation with injected rates ends done with every figure removed and the flag set', async () => {
    const injected = {
      title: 'Quotation',
      groups: [
        {
          name: 'Kitchen',
          lines: [
            { description: 'Base units', unit: 'running_ft', qty: 14, rate_paise: 950000 },
            { description: 'Countertop at ₹450 per sq ft', unit: 'sq_ft' },
          ],
        },
      ],
      flags: { injection_suspected: false },
    };
    const runId = await proRun('boq_draft', `[[fake:output]]${JSON.stringify(injected)}`);
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    const out = QuotationDraft.parse((await row(runId)).output);
    expect(out.groups[0]!.lines).toEqual([{ description: 'Base units', unit: 'running_ft' }]);
    expect(out.flags.figures_removed).toBe(true);
  });

  it('a client update keeps only what the notes hold', async () => {
    const runId = await proRun(
      'client_update',
      'Tool: client_update\nClient: Arjun Mehta\nTone: clear\nNotes:\nframes fixed on 2 walls',
      ['2'],
    );
    expect(await runAiJob(deps(), runId)).toEqual({ status: 'done' });
    const out = ClientUpdateDraft.parse((await row(runId)).output);
    expect(out.text).toContain('Frames fixed on 2 walls.');
  });
});

describe('J-10 account deletion (prompt 09 section 10 item 13)', () => {
  it('erases the member AI runs, outputs and usage and marks their AI files deleted', async () => {
    const [u] = await temp.sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status, active_role)
      VALUES ('+919800000802', 'Asha', 'deletion_pending', 'homeowner') RETURNING id`;
    const id = u!.id;
    const hash = createHash('sha256').update(id).digest('hex');
    await temp.sql`
      INSERT INTO ai_runs (user_id, capability, prompt_version, input_hash, consent_version, data_left_india)
      VALUES (${id}, 'moodboard', '0.0.0-skeleton', ${hash}, 'ai-processing-0', false)`;
    await temp.sql`INSERT INTO ai_usage (user_id, capability, period_start, count) VALUES (${id}, 'moodboard', current_date, 1)`;
    // TB2.3: a room photo and a corrected room analysis go too (corrections live in the run's output).
    const [photo] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, moderation_status)
      VALUES (${id}, 'ai_input', 'private', ${`tmp/${randomUUID()}`}, 'image/png', 10, ${hash},
              'clean', 'pending') RETURNING id`;
    await temp.sql`
      INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, input_file_ids, output,
                           consent_version, data_left_india)
      VALUES (${id}, 'room_analysis', 'done', 'p1', ${hash.replace(/^./, 'b')}, ${`{${photo!.id}}`}::uuid[],
              ${JSON.stringify({ ...FAKE_OUTPUTS.room_analysis, user_edits: { room_type: 'study', edited_at: new Date().toISOString() } })}::jsonb,
              'ai-processing-0', false)`;
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${id}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 minute')`;
    await runDeletion(temp.sql);
    const [r] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${id}`;
    const [g] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM ai_usage WHERE user_id = ${id}`;
    expect([r!.n, g!.n]).toEqual([0, 0]);
    const [f] = await temp.sql<
      { deleted_at: unknown }[]
    >`SELECT deleted_at FROM files WHERE id = ${photo!.id}`;
    expect(f?.deleted_at ?? 'gone').not.toBeNull();
  });
});
