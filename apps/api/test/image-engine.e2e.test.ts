import { randomUUID } from 'node:crypto';
import { AiImageRun, ErrorEnvelope, WorkspaceEditView } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-11: the image engine routes on the real AppModule (runs are queued; J-30 is the worker's suite).
 * Flag and capability switches, "not set up" without an adapter, ownership (404), the mask checks
 * (MASK_SIZE, MASK_EMPTY), idempotent replay, the generation record fields (`project_id`,
 * `negative_prompt`, `mask_file_id`, `credits_charged` 0), the envelope and the member limit.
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
const post = (t: string, path: string, body: object, key: string | null = randomUUID()) => {
  const r = request(server()).post(`/api/v1${path}`).set(bearer(t));
  return (key ? r.set('Idempotency-Key', key) : r).send(body);
};
const CAPS = [
  'room_edit',
  'image_generate',
  'image_outpaint',
  'image_enhance',
  'image_upscale',
  'room_redesign',
];
const FLAGS = ['image_edit', 'image_generate', 'image_outpaint', 'image_enhance', 'image_upscale'];

async function file(
  owner: string,
  purpose: string,
  w = 800,
  h2 = 600,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const id = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${`files/${id}/x.png`}, 'image/png', 100, ${w}, ${h2}, ${'d'.repeat(64)},
            ${JSON.stringify({ display: `files/${id}/x.png` })}::jsonb, ${JSON.stringify(extra)}::jsonb,
            ${extra.mask_refused ? 'blocked' : 'clean'}::scan_status, 'pending', true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function version(owner: string) {
  const f = await file(owner, 'ai_input');
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${owner}, 'Bedroom', 'bedroom') RETURNING id`;
  const [v] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p!.id}, ${owner}, 1, 'original', ${f}, ${f}, false) RETURNING id`;
  return { project: p!.id, version: v!.id, file: f };
}

async function output(owner: string) {
  const f = await file(owner, 'ai_output');
  const [r] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash, params, consent_version, data_left_india)
    VALUES (${owner}, 'room_redesign', 'done', 'fake', 'fake-1', 'local', 'p1', ${'e'.repeat(64)}, '{}'::jsonb, 'x', false) RETURNING id`;
  const [o] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${r!.id}, 0, ${f}) RETURNING id`;
  return o!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const make = memberFactory(h, '97530');
  ho = await make('Asha Rao', 'homeowner');
  other = await make('Ravi Kumar', 'homeowner');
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
  await setting('features.ai', { enabled: true });
  await setting('features.project_spine', { enabled: true });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.db.sql`DELETE FROM workspace_edits`;
  await h.db
    .sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
  for (const f of FLAGS) await setting(`features.${f}`, { enabled: true });
  await setting('ai.capabilities', Object.fromEntries(CAPS.map((c) => [c, true])));
  await setting('ai.providers', { fake: { enabled: true } });
  await setting(
    'ai.routes',
    Object.fromEntries(
      CAPS.map((c) => [c, { primary: 'fake', model_id: 'fake-image-1', region: 'local' }]),
    ),
  );
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.max_active_runs_per_user', 6);
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.valkey.flushdb();
});

describe('switches and set-up', () => {
  it('flag off is 404 FEATURE_OFF; switch off is 503 capability_off; no adapter here is 503 not set up', async () => {
    await setting('features.image_generate', { enabled: false });
    const off = await post(ho.token, '/ai/images/generate', {
      instruction: 'A sage kitchen',
      count: 1,
    }).expect(404);
    expect(codeOf(off.body)).toBe('FEATURE_OFF');
    await setting('features.image_generate', { enabled: true });
    await setting('ai.capabilities', { image_generate: false });
    const sw = await post(ho.token, '/ai/images/generate', {
      instruction: 'A sage kitchen',
      count: 1,
    }).expect(503);
    expect(ErrorEnvelope.parse(sw.body).error.details).toMatchObject({ reason: 'capability_off' });
    await setting('ai.capabilities', Object.fromEntries(CAPS.map((c) => [c, true])));
    // Staging without the image key: the route names a real adapter that is not registered here.
    await setting('ai.providers', { 'openai-image': { enabled: true } });
    await setting('ai.routes', {
      image_upscale: { primary: 'openai-image', model_id: 'gpt-image-2', region: 'global' },
    });
    const nk = await post(ho.token, `/ai/images/${await output(ho.userId)}/upscale`, {
      factor: 2,
    }).expect(503);
    expect(ErrorEnvelope.parse(nk.body).error).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'not_set_up' },
    });
  });

  it('a spend route without an idempotency key is refused', async () => {
    const r = await post(
      ho.token,
      '/ai/images/generate',
      { instruction: 'A hall', count: 1 },
      null,
    ).expect(400);
    expect(codeOf(r.body)).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});

describe('masked edits', () => {
  it('queues an edit with the mask, the negative and the spine project on its run; a replay returns it', async () => {
    const ws = await version(ho.userId);
    const mask = await file(ho.userId, 'ai_mask', 400, 300);
    const home = (await post(ho.token, '/home-projects', { name: 'Our flat' }, null)).body as {
      id?: string;
    };
    const projectId =
      home.id ??
      (
        await h.db.sql<
          { id: string }[]
        >`INSERT INTO home_projects (owner_user_id, name) VALUES (${ho.userId}, 'Our flat') RETURNING id`
      )[0]!.id;
    const key = randomUUID();
    const body = {
      base_version_id: ws.version,
      mask_file_id: mask,
      kind: 'material',
      scope: 'local',
      instruction: 'A teak wardrobe',
      negative: 'clutter',
      home_project_id: projectId,
    };
    const first = WorkspaceEditView.parse(
      (
        await post(ho.token, `/workspace/projects/${ws.project}/masked-edits`, body, key).expect(
          202,
        )
      ).body,
    );
    expect(first).toMatchObject({
      status: 'queued',
      base_version_id: ws.version,
      kind: 'material',
    });
    const [run] = await h.db.sql<
      {
        mask_file_id: string;
        negative_prompt: string;
        project_id: string;
        credits_charged: number;
        capability: string;
      }[]
    >`
      SELECT mask_file_id, negative_prompt, project_id, credits_charged, capability::text FROM ai_runs WHERE id = ${first.run_id}`;
    expect(run).toEqual({
      mask_file_id: mask,
      negative_prompt: 'clutter',
      project_id: projectId,
      credits_charged: 0,
      capability: 'room_edit',
    });
    const again = await post(
      ho.token,
      `/workspace/projects/${ws.project}/masked-edits`,
      body,
      key,
    ).expect(202);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(first.id);
    const read = WorkspaceEditView.parse(
      (
        await request(server())
          .get(`/api/v1/workspace/projects/${ws.project}/masked-edits/${first.id}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(read.id).toBe(first.id);
  });

  it("refuses another shape (MASK_SIZE), an empty mask (MASK_EMPTY), and what is not the caller's (404)", async () => {
    const ws = await version(ho.userId);
    const base = {
      base_version_id: ws.version,
      kind: 'colour',
      scope: 'local',
      instruction: 'Sage walls',
    };
    const square = await file(ho.userId, 'ai_mask', 500, 500);
    expect(
      codeOf(
        (
          await post(ho.token, `/workspace/projects/${ws.project}/masked-edits`, {
            ...base,
            mask_file_id: square,
          }).expect(422)
        ).body,
      ),
    ).toBe('MASK_SIZE');
    const empty = await file(ho.userId, 'ai_mask', 800, 600, { mask_refused: 'MASK_EMPTY' });
    expect(
      codeOf(
        (
          await post(ho.token, `/workspace/projects/${ws.project}/masked-edits`, {
            ...base,
            mask_file_id: empty,
          }).expect(422)
        ).body,
      ),
    ).toBe('MASK_EMPTY');
    const theirs = await file(other.userId, 'ai_mask', 800, 600);
    await post(ho.token, `/workspace/projects/${ws.project}/masked-edits`, {
      ...base,
      mask_file_id: theirs,
    }).expect(404);
    await post(other.token, `/workspace/projects/${ws.project}/masked-edits`, {
      ...base,
      scope: 'whole',
    }).expect(404);
    await post(ho.token, `/workspace/projects/${ws.project}/masked-edits`, { ...base }).expect(400);
  });
});

describe('the other routes', () => {
  it("generate, outpaint, enhance and upscale queue runs with their labels; another member's output is 404", async () => {
    const g = AiImageRun.parse(
      (
        await post(ho.token, '/ai/images/generate', {
          instruction: 'A sage kitchen',
          negative: 'people',
          count: 2,
          aspect: '3:2',
        }).expect(202)
      ).body,
    );
    expect(g).toMatchObject({
      capability: 'image_generate',
      status: 'queued',
      labels: ['made_with_ai'],
    });
    const out = await output(ho.userId);
    const o = AiImageRun.parse(
      (await post(ho.token, `/ai/images/${out}/outpaint`, { target_aspect: '16:9' }).expect(202))
        .body,
    );
    expect(o.capability).toBe('image_outpaint');
    const e = AiImageRun.parse(
      (await post(ho.token, `/ai/images/${out}/enhance`, { tier: 'basic' }).expect(202)).body,
    );
    expect(e.labels).toEqual(['adjusted_no_ai']);
    const u = AiImageRun.parse(
      (await post(ho.token, `/ai/images/${out}/upscale`, { factor: 4 }).expect(202)).body,
    );
    expect(u.labels).toEqual(['enlarged_no_detail']);
    await post(other.token, `/ai/images/${out}/upscale`, { factor: 2 }).expect(404);
    const read = AiImageRun.parse(
      (
        await request(server())
          .get(`/api/v1/ai/images/runs/${u.run_id}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(read.run_id).toBe(u.run_id);
    await request(server())
      .get(`/api/v1/ai/images/runs/${u.run_id}`)
      .set(bearer(other.token))
      .expect(404);
  });

  it("G-12: the image routes also take one of the caller's own versions, the original included", async () => {
    const ws = await version(ho.userId);
    const u = AiImageRun.parse(
      (await post(ho.token, `/ai/images/${ws.version}/upscale`, { factor: 2 }).expect(202)).body,
    );
    expect(u.capability).toBe('image_upscale');
    await post(other.token, `/ai/images/${ws.version}/enhance`, { tier: 'basic' }).expect(404);
  });

  it("variations are a child of the version's run", async () => {
    const ws = await version(ho.userId);
    const v = AiImageRun.parse(
      (
        await post(ho.token, `/workspace/projects/${ws.project}/variations`, {
          version_id: ws.version,
          count: 3,
        }).expect(202)
      ).body,
    );
    expect(v.capability).toBe('room_redesign');
    const [r] = await h.db.sql<
      { concepts: string }[]
    >`SELECT params ->> 'concepts' AS concepts FROM ai_runs WHERE id = ${v.run_id}`;
    expect(r!.concepts).toBe('3');
  });

  it('a spine project the caller cannot edit is 404 PROJECT_NOT_FOUND', async () => {
    const [p] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO home_projects (owner_user_id, name) VALUES (${other.userId}, 'Theirs') RETURNING id`;
    const r = await post(ho.token, '/ai/images/generate', {
      instruction: 'A hall',
      count: 1,
      home_project_id: p!.id,
    }).expect(404);
    expect(codeOf(r.body)).toBe('PROJECT_NOT_FOUND');
  });

  it('the envelope pauses spend (503) and the member limit refuses (429)', async () => {
    await setting('ai.envelope_paise_month', 0);
    const gw = h.app.get(AiGatewayService);
    // The fake prices at 0; a paused month is the envelope reached by recorded spend.
    await h.db.sql`UPDATE ai_runs SET cost_paise = 100 WHERE user_id = ${ho.userId}`;
    expect(await gw.envelopeReached(0)).toBe(true);
    const paused = await post(ho.token, '/ai/images/generate', {
      instruction: 'A study',
      count: 1,
    });
    expect([503]).toContain(paused.status);
    await h.db.sql`DELETE FROM settings WHERE key = 'ai.envelope_paise_month'`;
    await setting('ai.limits', { image_generate: { count: 1, period_days: 7, warn_at: 1 } });
    await h.db.sql`INSERT INTO ai_usage (user_id, capability, period_start, count)
                   VALUES (${ho.userId}, 'image_generate', current_date - (extract(epoch FROM now())::bigint / 86400 % 7)::int, 1)
                   ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = 1`;
    const limited = await post(ho.token, '/ai/images/generate', {
      instruction: 'A balcony',
      count: 1,
    });
    expect(limited.status).toBe(429);
    expect(codeOf(limited.body)).toBe('AI_LIMIT_REACHED');
  });
});
