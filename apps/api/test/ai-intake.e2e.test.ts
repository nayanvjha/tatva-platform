import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTAKE_FIXTURES } from '@tatva/ai';
import { AiRunList, AiStatus, ErrorEnvelope, RoomPhotoCheck } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AiRegistry } from '@tatva/ai';
import type { AiProvider } from '@tatva/contracts';
import { AiIntakeService } from '../src/modules/ai/intake';
import { AI_REGISTRY } from '../src/modules/ai/registry.token';
import { FAKE_FALLBACK_MODEL, runsOf, useFallbackRoute } from './fallback-route';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { sha, uploads } from './uploads';

/**
 * TB-2 photo intake (TB2.2; D-TB-11, D-TB-12, D-TB-21, D-TB-22). Every result is reached with a
 * fixture image through the fake adapter: three answer 200 with a warning, one 200 ok, three are
 * refused by the service and four by the size, type or scan checks before the model is asked. A
 * refused photo leaves no row in use and no object in storage.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
let aiNoticeId: string;
let up: ReturnType<typeof uploads>;
let intake: AiIntakeService;

const server = () => h.app.getHttpServer();
const FIXTURES = join(__dirname, 'ai/fixtures');
const bytesOf = (file: string) => readFileSync(join(FIXTURES, file));
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switches = async (ai: boolean, roomAnalysis: boolean) => {
  await setting('features.ai', { enabled: ai });
  await setting('ai.capabilities', {
    room_analysis: roomAnalysis,
    design_brief: false,
    room_redesign: false,
    moodboard: false,
  });
};
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const check = (token: string, fileId: string) =>
  request(server())
    .post('/api/v1/ai/room-photos')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ file_id: fileId });
const createAiFile = (token: string, bytes: Buffer, over: Record<string, unknown> = {}) =>
  request(server())
    .post('/api/v1/files')
    .set(bearer(token))
    .send({
      purpose: 'ai_input',
      mime: 'image/png',
      size_bytes: bytes.length,
      sha256: sha(bytes),
      ...over,
    });

/** Uploaded, completed and left as J-12 leaves an `ai_input` photo (private, moderation pending). */
async function photo(token: string, bytes: Buffer, scanned = true): Promise<string> {
  const created = await createAiFile(token, bytes).expect(201);
  const target = created.body.upload as Parameters<typeof up.upload>[0];
  const sent = await up.upload(target, bytes, { 'Content-Type': 'image/png' });
  expect(sent.status).toBe(204);
  await request(server())
    .post(`/api/v1/files/${created.body.file_id}/complete`)
    .set(bearer(token))
    .expect(202);
  if (scanned) {
    await up.processed(created.body.file_id, 'pending');
    await h.db.sql`UPDATE files SET width = 16, height = 16 WHERE id = ${created.body.file_id}`;
  }
  return created.body.file_id as string;
}

async function storedObjects(fileId: string): Promise<number> {
  const [row] = await h.db.sql<{ storage_key: string; variants: Record<string, string> | null }[]>`
    SELECT storage_key, variants FROM files WHERE id = ${fileId}`;
  const all = [row!.storage_key, ...Object.values(row!.variants ?? {})];
  let n = 0;
  for (const k of all) if (await up.storage.head(k)) n += 1;
  return n;
}

async function deleted(fileId: string): Promise<boolean> {
  const [row] = await h.db.sql<{ deleted_at: Date | null }[]>`
    SELECT deleted_at FROM files WHERE id = ${fileId}`;
  return row!.deleted_at !== null;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  up = uploads(h);
  intake = h.app.get(AiIntakeService);
  const member = memberFactory(h, '9878');
  ho = await member('Neha Sharma', 'homeowner');
  other = await member('Ravi Kumar', 'homeowner');
  pro = await member('Kavya Rao', 'professional');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNoticeId = n!.id;
  for (const p of [ho, other]) {
    await switches(true, false);
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(p.token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: aiNoticeId, purposes: ['ai_processing'] }] })
      .expect(201);
  }
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await switches(true, true);
  intake.scanWaitMs = 10_000;
});

describe('ai_input uploads (D-TB-11)', () => {
  const ok = () => bytesOf(INTAKE_FIXTURES[0]!.file);

  it('is refused while features.ai or the room analysis switch is off', async () => {
    await switches(false, true);
    expect(code((await createAiFile(ho.token, ok()).expect(403)).body).code).toBe(
      'FILE_PURPOSE_NOT_ALLOWED',
    );
    await switches(true, false);
    expect(code((await createAiFile(ho.token, ok()).expect(403)).body).code).toBe(
      'FILE_PURPOSE_NOT_ALLOWED',
    );
  });

  it('is allowed for a homeowner when both are on, private and unmoderated, and refused for a professional', async () => {
    const res = await createAiFile(ho.token, ok()).expect(201);
    const [row] = await h.db.sql<{ visibility: string; moderation_status: string }[]>`
      SELECT visibility, moderation_status FROM files WHERE id = ${res.body.file_id}`;
    expect(row).toEqual({ visibility: 'private', moderation_status: 'pending' });
    expect(code((await createAiFile(pro.token, ok()).expect(403)).body).code).toBe(
      'FILE_PURPOSE_NOT_ALLOWED',
    );
  });

  it('applies the ai.intake size and type limits', async () => {
    const big = await createAiFile(ho.token, ok(), { size_bytes: 12_582_913 }).expect(413);
    expect(code(big.body)).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { max_bytes: 12_582_912 },
    });
    await setting('ai.intake', { max_bytes: 12_582_912, min_edge: 640, mimes: ['image/jpeg'] });
    try {
      expect(code((await createAiFile(ho.token, ok()).expect(400)).body).code).toBe(
        'FILE_TYPE_NOT_ALLOWED',
      );
    } finally {
      await setting('ai.intake', {
        max_bytes: 12_582_912,
        min_edge: 640,
        mimes: ['image/jpeg', 'image/png', 'image/webp'],
      });
    }
  });
});

describe('POST /ai/room-photos: the nine results (D-TB-12)', () => {
  for (const f of INTAKE_FIXTURES) {
    it(`${f.name}: ${f.refusal ? `422 ${f.refusal}, photo deleted` : f.warnings.length ? `200 warn ${f.warnings.join(',')}` : '200 ok'}`, async () => {
      const fileId = await photo(ho.token, bytesOf(f.file));
      const res = await check(ho.token, fileId);
      if (f.refusal) {
        expect(res.status).toBe(422);
        expect(code(res.body)).toMatchObject({
          code: 'AI_PHOTO_REFUSED',
          details: { reason: f.refusal },
        });
        expect(await deleted(fileId)).toBe(true);
        expect(await storedObjects(fileId)).toBe(0);
      } else {
        expect(res.status).toBe(200);
        expect(RoomPhotoCheck.parse(res.body)).toEqual({
          file_id: fileId,
          result: f.warnings.length ? 'warn' : 'ok',
          reasons: f.warnings,
        });
        expect(await deleted(fileId)).toBe(false);
        expect(await storedObjects(fileId)).toBeGreaterThan(0);
      }
    });
  }

  it('wrong_file: a photo the scan blocked is refused before the model and deleted', async () => {
    const fileId = await photo(ho.token, bytesOf('ok.png'), false);
    await h.db.sql`UPDATE files SET scan_status = 'blocked' WHERE id = ${fileId}`;
    const res = await check(ho.token, fileId).expect(422);
    expect(code(res.body)).toMatchObject({
      code: 'AI_PHOTO_REFUSED',
      details: { reason: 'wrong_file' },
    });
    expect(await deleted(fileId)).toBe(true);
    expect(await storedObjects(fileId)).toBe(0);
  });

  it('too_large: a photo over ai.intake.max_bytes is refused before the model and deleted', async () => {
    const fileId = await photo(ho.token, bytesOf('ok.png'));
    await h.db.sql`UPDATE files SET size_bytes = 12582913 WHERE id = ${fileId}`;
    const res = await check(ho.token, fileId).expect(422);
    expect(code(res.body)).toMatchObject({
      code: 'AI_PHOTO_REFUSED',
      details: { reason: 'too_large' },
    });
    expect(await deleted(fileId)).toBe(true);
    expect(await storedObjects(fileId)).toBe(0);
  });
});

describe('POST /ai/room-photos: rules around the check', () => {
  it('waits for the scan, then answers still_checking and keeps the photo (D-TB-22)', async () => {
    intake.scanWaitMs = 300;
    const fileId = await photo(ho.token, bytesOf('ok.png'), false);
    const res = await check(ho.token, fileId).expect(422);
    expect(code(res.body)).toMatchObject({
      code: 'AI_PHOTO_UNCLEAR',
      details: { reason: 'still_checking' },
    });
    expect(await deleted(fileId)).toBe(false);
  });

  it("answers 404 for another member's photo and for a photo of another purpose (IDOR)", async () => {
    const theirs = await photo(other.token, bytesOf('ok.png'));
    expect(code((await check(ho.token, theirs).expect(404)).body).code).toBe('NOT_FOUND');
    expect(await deleted(theirs)).toBe(false);
    expect(code((await check(ho.token, randomUUID()).expect(404)).body).code).toBe('NOT_FOUND');
  });

  it('is homeowner only (D-TB-16)', async () => {
    await check(pro.token, randomUUID()).expect(403);
  });

  it('answers AI_DISABLED while features.ai or the capability switch is off (D-TB-10)', async () => {
    const fileId = await photo(ho.token, bytesOf('ok.png'));
    await switches(false, true);
    expect(code((await check(ho.token, fileId).expect(503)).body).code).toBe('AI_DISABLED');
    await switches(true, false);
    expect(code((await check(ho.token, fileId).expect(503)).body)).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'capability_off' },
    });
    const status = AiStatus.parse(
      (await request(server()).get('/api/v1/ai/status').set(bearer(ho.token)).expect(200)).body,
    );
    expect(status.capabilities.room_analysis?.enabled).toBe(false);
    await switches(true, true);
    const on = AiStatus.parse(
      (await request(server()).get('/api/v1/ai/status').set(bearer(ho.token)).expect(200)).body,
    );
    expect(on.capabilities.room_analysis?.enabled).toBe(true);
    expect(on.capabilities.design_brief?.enabled).toBe(false);
  });

  it('records each check as an intake run that is never a use and never listed (D-TB-21)', async () => {
    await h.db.sql`DELETE FROM ai_runs`;
    const fileId = await photo(ho.token, bytesOf('ok.png'));
    await check(ho.token, fileId).expect(200);
    const refusedId = await photo(ho.token, bytesOf('person.png'));
    await check(ho.token, refusedId).expect(422);
    const rows = await h.db.sql<
      { status: string; params: Record<string, unknown>; provider: string }[]
    >`
      SELECT status, params, provider FROM ai_runs WHERE user_id = ${ho.userId} ORDER BY created_at`;
    expect(rows.map((r) => [r.status, r.params.stage, r.provider])).toEqual([
      ['done', 'intake', 'fake'],
      ['unclear_photo', 'intake', 'fake'],
    ]);
    const usage = await h.db.sql`SELECT 1 FROM ai_usage WHERE user_id = ${ho.userId}`;
    expect(usage.length).toBe(0);
    const list = AiRunList.parse(
      (await request(server()).get('/api/v1/ai/runs').set(bearer(ho.token)).expect(200)).body,
    );
    expect(list.data).toEqual([]);
  });

  it('W0.05 AC-06: the primary fails, the fallback answers through callCapability, one run names it', async () => {
    const fileId = await photo(ho.token, bytesOf('ok.png'));
    const before = (await runsOf(h, ho.userId, 'room_analysis')).length;
    const restore = await useFallbackRoute(h, 'room_analysis');
    try {
      const res = await check(ho.token, fileId).expect(200);
      expect(RoomPhotoCheck.parse(res.body).result).toBe('ok');
      const runs = await runsOf(h, ho.userId, 'room_analysis');
      expect(runs).toHaveLength(before + 1);
      expect(runs[0]).toMatchObject({ status: 'done', answered_model: FAKE_FALLBACK_MODEL });
    } finally {
      await restore();
    }
  });

  it('W0.05 AC-07: an answer outside its contract on every route is the old 503, nothing reaches the member', async () => {
    const fileId = await photo(ho.token, bytesOf('ok.png'));
    const restore = await useFallbackRoute(h, 'room_analysis');
    const registry = h.app.get<AiRegistry>(AI_REGISTRY);
    const fake = (registry as unknown as { adapters: Map<string, AiProvider> }).adapters.get(
      'fake',
    )!;
    const real = fake.analyseImage.bind(fake);
    let calls = 0;
    fake.analyseImage = async (req) => {
      calls += 1;
      return { ...(await real(req)), output: { refusal: 'a cat', warnings: 'none' } };
    };
    try {
      const res = await check(ho.token, fileId).expect(503);
      expect(code(res.body)).toMatchObject({
        code: 'AI_DISABLED',
        details: { reason: 'unavailable' },
      });
      expect(res.body).not.toHaveProperty('result');
      // The primary is down (one call and one retry), then the fallback answers outside the contract.
      expect(calls).toBe(3);
      const [run] = await runsOf(h, ho.userId, 'room_analysis');
      expect(run).toMatchObject({ status: 'failed' });
      const [stored] = await h.db.sql<{ output: unknown; error_code: string }[]>`
        SELECT output, error_code FROM ai_runs WHERE id = ${run!.id}`;
      expect(stored).toEqual({ output: null, error_code: 'PROVIDER_UNAVAILABLE' });
    } finally {
      fake.analyseImage = real;
      await restore();
    }
  });

  it('applies the ai.write rate bucket', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"ai_write_per_min":2}'::jsonb WHERE key = 'limits.rate'`;
    try {
      const id = randomUUID();
      await check(ho.token, id).expect(404);
      await check(ho.token, id).expect(404);
      await check(ho.token, id).expect(429);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"ai_write_per_min":20}'::jsonb WHERE key = 'limits.rate'`;
    }
  });
});

it('fixture files are the bytes the fake knows', () => {
  for (const f of INTAKE_FIXTURES) expect(sha(bytesOf(f.file))).toBe(f.sha256);
});
