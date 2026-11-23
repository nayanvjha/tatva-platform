import { createHash, randomUUID } from 'node:crypto';
import { AiRegistry, FakeAdapter } from '@tatva/ai';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageResult,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import type { Storage } from '@tatva/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob } from '../src/ai/run';

/**
 * EC-010 (D-EC-1002): catalogue product photos travel with a redesign as reference images. The
 * worker checks each again before the call (permission in force that allows changes, product
 * approved and active) and sends them right after the room's main view. A photo that no longer
 * qualifies fails the run before any provider call. No storage is touched: the adapter records
 * what it was sent and then refuses, so nothing is stored.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let mainView: string;
let otherView: string;
let permissionId: string;
let productId: string;
let productPhoto: string;
const log = { info: vi.fn(), warn: vi.fn() };
const storage = {
  signedRead: (key: string) => Promise.resolve({ url: `https://storage.test/${key}` }),
} as unknown as Storage;

const sent: ImageEditRequest[] = [];

/** Records each image call, then refuses it (a final answer, so no retry and nothing stored). */
class RecordingAdapter implements AiProvider {
  readonly name = 'fake';
  readonly safety = new FakeAdapter().safety;
  readonly features = new FakeAdapter().features;
  analyseImage(): Promise<StructuredResult> {
    return Promise.reject(new AiProviderError('refused'));
  }
  generateText(): Promise<StructuredResult> {
    return Promise.reject(new AiProviderError('refused'));
  }
  editImage(req: ImageEditRequest): Promise<ImageResult> {
    sent.push(req);
    return Promise.reject(new AiProviderError('refused'));
  }
  estimate(_op: AiOperation, _r: StructuredRequest | ImageEditRequest): CostEstimate {
    return { paise: 0, basis: 'test' };
  }
  health() {
    return Promise.resolve({ ok: true, latency_ms: 0 });
  }
}

const deps = () => ({
  sql: temp.sql,
  storage,
  registry: new AiRegistry([new RecordingAdapter()]),
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

const sha = () => createHash('sha256').update(randomUUID()).digest('hex');

async function file(ownerId: string, purpose: string): Promise<string> {
  const id = randomUUID();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width,
                       height, sha256, variants, scan_status, moderation_status, exif_stripped,
                       upload_completed_at)
    VALUES (${id}, ${ownerId}, ${purpose}::file_purpose, 'private', ${`test/${id}`}, 'image/jpeg',
            1000, 800, 600, ${sha()}, ${JSON.stringify({ display: `test/${id}/d` })}::jsonb,
            'clean', 'approved', true, now())`;
  return id;
}

async function newRun(refs: string[]): Promise<string> {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, reference_file_ids, params, consent_version,
                         data_left_india)
    VALUES (${owner}, 'room_redesign'::ai_capability, 'fake', 'fake-image-1', 'local',
            '0.0.0-skeleton', ${sha()}, ${`{${mainView},${otherView}}`}::uuid[],
            ${`{${refs.join(',')}}`}::uuid[], ${JSON.stringify({ concepts: 1, instruction: 'x' })}::jsonb,
            'ai-processing-0', false)
    RETURNING id`;
  return r!.id;
}

const outcome = async (runId: string) =>
  (
    await temp.sql<{ status: string; error_code: string | null }[]>`
      SELECT status::text, error_code FROM ai_runs WHERE id = ${runId}`
  )[0]!;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000810', 'TEST Owner', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  mainView = await file(owner, 'ai_input');
  otherView = await file(owner, 'ai_input');
  const [holder] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000811', 'TEST Library', 'active', 'homeowner') RETURNING id`;
  productPhoto = await file(holder!.id, 'library_asset');
  const [maker] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name) VALUES ('test-ref-maker', 'TEST Ref Maker')
    RETURNING id`;
  const [src] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, maker_id)
    VALUES ('maker_specification', 'TEST FIXTURE ref spec', ${maker!.id}) RETURNING id`;
  const [perm] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter', true, false,
            true, true)
    RETURNING id`;
  permissionId = perm!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_products (maker_id, slug, name, category, review_state, source_id)
    VALUES (${maker!.id}, 'test-ref-sofa', 'TEST Ref sofa', 'sofa', 'approved', ${src!.id})
    RETURNING id`;
  productId = p!.id;
  await temp.sql`
    INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text)
    VALUES (${productId}, ${productPhoto}, ${permissionId}, 'TEST sofa from the front')`;
  await temp.sql`INSERT INTO settings (key, value, description)
    VALUES ('ai.routes', ${JSON.stringify({
      room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    })}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  await temp.sql`INSERT INTO settings (key, value, description)
    VALUES ('ai.providers', ${JSON.stringify({ fake: { enabled: true } })}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
});

afterAll(async () => {
  await temp?.drop();
});

beforeEach(() => {
  sent.length = 0;
});

describe('reference images (EC-010, D-EC-1002)', () => {
  it('sends the room first, then the product photo, then the other view', async () => {
    const runId = await newRun([productPhoto]);
    await runAiJob(deps(), runId);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.images.map((i) => i.file_id)).toEqual([mainView, productPhoto, otherView]);
  });

  it('sends only the room when the run has no references', async () => {
    const runId = await newRun([]);
    await runAiJob(deps(), runId);
    expect(sent[0]!.images.map((i) => i.file_id)).toEqual([mainView, otherView]);
  });

  it('fails before any call when the permission no longer allows changes', async () => {
    await temp.sql`UPDATE catalogue_source_permissions SET allow_transform = false
                    WHERE id = ${permissionId}`.catch(async () => {
      // The 0059 guard keeps permission records unchanged; a new record replaces it instead.
      await temp.sql`UPDATE catalogue_source_permissions SET revoked_at = now(),
                       revoked_reason = 'TEST FIXTURE revoked' WHERE id = ${permissionId}`;
    });
    const runId = await newRun([productPhoto]);
    await runAiJob(deps(), runId);
    expect(sent).toHaveLength(0);
    expect(await outcome(runId)).toEqual({ status: 'failed', error_code: 'INPUT_UNAVAILABLE' });
  });

  it('refuses a file that is not a catalogue photo at all', async () => {
    const stranger = await file(owner, 'ai_input');
    const runId = await newRun([stranger]);
    await runAiJob(deps(), runId);
    expect(sent).toHaveLength(0);
    expect(await outcome(runId)).toEqual({ status: 'failed', error_code: 'INPUT_UNAVAILABLE' });
  });
});
