import { randomUUID } from 'node:crypto';
import { AiImageRun, ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * AI3-07: `POST /ai/images/concepts` ("Start from an idea") on the real AppModule. Runs are queued
 * (the worker's suite runs them). The flag off refuses before anything is read; the seed 102 prompt
 * rows; the brief compiled with the category prompt and active instruction rules; the
 * run read back as a `visual_concept` with its category; owner checks and idempotent replay.
 */
let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const post = (t: string, body: object, key: string | null = randomUUID()) => {
  const r = request(server()).post('/api/v1/ai/images/concepts').set(bearer(t));
  return (key ? r.set('Idempotency-Key', key) : r).send(body);
};
const brief = {
  category: 'ceiling',
  subject: 'living_room',
  style: 'Warm modern',
  materials: ['wood slats'],
  notes: 'Cove light all round.',
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const make = memberFactory(h, '97531');
  ho = await make('Meera Iyer', 'homeowner');
  other = await make('Kiran Shah', 'homeowner');
  await setting('features.ai', { enabled: true });
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing' AND language = 'en' AND effective_at <= now()
     ORDER BY effective_at DESC LIMIT 1`;
  for (const who of [ho, other])
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(who.token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect((r) => {
        if (r.status >= 300) throw new Error(`consent ${r.status} ${JSON.stringify(r.body)}`);
      });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.db
    .sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
  await setting('features.image_generate', { enabled: true });
  await setting('ai.capabilities', { image_generate: true });
  await setting('ai.providers', { fake: { enabled: true } });
  await setting('ai.routes', {
    image_generate: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.max_active_runs_per_user', 6);
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.db.sql`DELETE FROM ai_rules WHERE id LIKE 'AI307-%'`;
  await h.valkey.flushdb();
});

describe('AI3-07 seed 102', () => {
  it('stores the four category prompts inactive (the plain generate prompt keeps its row)', async () => {
    const rows = await h.db.sql<{ version: string; active: boolean }[]>`
      SELECT version, active FROM ai_prompts
       WHERE capability = 'image_generate' AND version LIKE '%concept.p1' ORDER BY version`;
    expect(rows).toEqual([
      { version: 'ceiling_concept.p1', active: false },
      { version: 'exterior_concept.p1', active: false },
      { version: 'furniture_concept.p1', active: false },
      { version: 'wall_concept.p1', active: false },
    ]);
  });
});

describe('POST /ai/images/concepts', () => {
  it('flag off is 404 FEATURE_OFF and makes no run', async () => {
    await setting('features.image_generate', { enabled: false });
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId}`;
    const r = await post(ho.token, { brief, count: 1 }).expect(404);
    expect(codeOf(r.body)).toBe('FEATURE_OFF');
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId}`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('capability switch off is 503 capability_off', async () => {
    await setting('ai.capabilities', { image_generate: false });
    const r = await post(ho.token, { brief, count: 1 }).expect(503);
    expect(ErrorEnvelope.parse(r.body).error.details).toMatchObject({ reason: 'capability_off' });
  });

  it('refuses a subject from another category and an unknown field (strict body)', async () => {
    expect(
      codeOf((await post(ho.token, { brief: { ...brief, subject: 'sofa' }, count: 1 })).body),
    ).toBe('VALIDATION_FAILED');
    expect(codeOf((await post(ho.token, { brief, count: 1, instruction: 'free text' })).body)).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('queues an image_generate run from the compiled brief with active rules; a replay returns it', async () => {
    await h.db.sql`
      INSERT INTO ai_rules (id, version, kind, domain, title, value, status, basis, confidence, source, source_kind)
      VALUES ('AI307-CEIL', 1, 'instruction', 'ceiling', 'Cove light', '{"text":"Keep cove lights warm white."}'::jsonb,
              'active', 'assumption', 'low', 'AI3-07 test', 'seed')`;
    const key = randomUUID();
    const first = AiImageRun.parse(
      (await post(ho.token, { brief, count: 2, aspect: '4:3' }, key).expect(202)).body,
    );
    expect(first).toMatchObject({
      capability: 'image_generate',
      status: 'queued',
      concept_category: 'ceiling',
      design_status: 'visual_concept',
    });
    const [run] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${first.run_id}`;
    const params = (typeof run!.params === 'string' ? JSON.parse(run!.params) : run!.params) as {
      instruction: string;
      concepts: number;
      aspect: string;
      concept: { category: string; prompt_version: string; rules: number };
    };
    expect(params).toMatchObject({
      concepts: 2,
      aspect: '4:3',
      concept: { category: 'ceiling', prompt_version: 'ceiling_concept.p1' },
    });
    expect(params.instruction).toMatch(/^A realistic interior photograph of a ceiling design/);
    expect(params.instruction).toContain('Subject: living room.');
    expect(params.instruction).toContain('Materials: wood slats.');
    expect(params.concept.rules).toBe(1);
    expect(params.instruction).toContain('- Keep cove lights warm white.');
    const again = await post(ho.token, { brief, count: 2, aspect: '4:3' }, key).expect(202);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(AiImageRun.parse(again.body).run_id).toBe(first.run_id);
  });

  it('the run reads back to its owner only (404 for another member)', async () => {
    const run = AiImageRun.parse(
      (
        await post(ho.token, {
          brief: { category: 'furniture', subject: 'sofa' },
          count: 1,
        }).expect(202)
      ).body,
    );
    const mine = await request(server())
      .get(`/api/v1/ai/images/runs/${run.run_id}`)
      .set(bearer(ho.token))
      .expect(200);
    expect(AiImageRun.parse(mine.body)).toMatchObject({
      concept_category: 'furniture',
      design_status: 'visual_concept',
    });
    await request(server())
      .get(`/api/v1/ai/images/runs/${run.run_id}`)
      .set(bearer(other.token))
      .expect(404);
  });

  it('a missing category prompt answers not set up yet', async () => {
    await h.db.sql`
      UPDATE ai_prompts SET version = 'wall_concept.p1-held' WHERE capability = 'image_generate' AND version = 'wall_concept.p1'`;
    try {
      const r = await post(ho.token, {
        brief: { category: 'wall', subject: 'tv_wall' },
        count: 1,
      }).expect(503);
      expect(ErrorEnvelope.parse(r.body).error).toMatchObject({
        code: 'AI_DISABLED',
        details: { reason: 'not_set_up' },
      });
    } finally {
      await h.db.sql`
        UPDATE ai_prompts SET version = 'wall_concept.p1' WHERE capability = 'image_generate' AND version = 'wall_concept.p1-held'`;
    }
  });
});
