import { createHash, randomUUID } from 'node:crypto';
import {
  AdminAiMetrics,
  AdminAiPromptList,
  AdminAiRunDetail,
  AdminAiSettingsView,
  ErrorEnvelope,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SETTING } from '../src/modules/settings/keys';
import { createHarness, type Harness } from './harness';
import { memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * ARD 13 (prompt 13 I.8): the staff AI settings read and write, the prompt list, the run detail and
 * the metrics. Every write is super admin only, audited with before and after, and invalidates the
 * settings cache; reads are Ops and Super admin; no key value ever appears.
 */

let h: Harness;
let ops: string;
let sup: string;
let support: string;
let userId: string;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const reason = (t: request.Test, r = 'Provider outage drill') =>
  t.set('X-Action-Reason', encodeURIComponent(r));
const post = (cookie: string, body: object) =>
  request(server())
    .post('/api/v1/admin/ai/settings')
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN)
    .send(body);
const get = (cookie: string, path: string) =>
  request(server()).get(`/api/v1/admin/ai${path}`).set('Cookie', cookie);

async function lastAudit(): Promise<{
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}> {
  const [row] = await h.db.sql<{ before: unknown; after: unknown }[]>`
    SELECT before, after FROM audit_log WHERE action = 'ai.settings_update' ORDER BY created_at DESC LIMIT 1`;
  const parse = (v: unknown) =>
    (typeof v === 'string' ? JSON.parse(v) : v) as Record<string, unknown>;
  return { before: parse(row!.before), after: parse(row!.after) };
}

interface RunSeed {
  capability: string;
  status: string;
  latency?: number | null;
  attempt?: number;
  cost?: number;
  error?: string | null;
  provider?: string;
  at: string;
}

async function run(s: RunSeed): Promise<string> {
  const id = randomUUID();
  await h.db.sql`
    INSERT INTO ai_runs (id, user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         params, attempt, cost_paise, latency_ms, error_code, consent_version, data_left_india,
                         created_at, started_at, finished_at)
    VALUES (${id}, ${userId}, ${s.capability}::ai_capability, ${s.status}::ai_run_status, ${s.provider ?? 'fake'},
            'fake-1', 'local', 'c4', ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ brief: 'Warm teak living room', concepts: 2 })}::jsonb,
            ${s.attempt ?? 1}, ${s.cost ?? 0}, ${s.latency ?? null}, ${s.error ?? null}, 'v1', false,
            ${s.at}::timestamptz, ${s.at}::timestamptz, ${s.at}::timestamptz)`;
  return id;
}

async function file(): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${userId}, 'ai_output', 'private', ${key}, 'image/jpeg', 2048, 1600, 1200,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            'ai_output')`;
  return id;
}

async function output(
  runId: string,
  index: number,
  kept = false,
): Promise<{ id: string; fileId: string }> {
  const fileId = await file();
  const [o] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id, kept, kept_at, checks)
    VALUES (${runId}, ${index}, ${fileId}, ${kept}, ${kept ? new Date().toISOString() : null},
            ${JSON.stringify({ size: true, aspect: true })}::jsonb)
    RETURNING id`;
  return { id: o!.id, fileId };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  ops = await staffSession(h, 'ops-ai-settings@tatva.test', 'ops');
  sup = await staffSession(h, 'founder-ai-settings@tatva.test', 'super_admin');
  support = await staffSession(h, 'support-ai-settings@tatva.test', 'support');
  userId = (await memberFactory(h, '98713')('Kavya Rao', 'homeowner')).userId;
});

afterAll(async () => {
  await h?.close();
});

describe('GET /admin/ai/settings', () => {
  it('Ops and Super admin read; Support is refused; no key value in the body', async () => {
    const res = await get(ops, '/settings').expect(200);
    const view = AdminAiSettingsView.parse(res.body);
    expect(view.adapters.map((a) => a.name)).toEqual(
      expect.arrayContaining(['fake', 'anthropic', 'gemini', 'openai-image', 'fal']),
    );
    expect(view.adapters.find((a) => a.name === 'fake')?.set_up).toBe(true);
    expect(view.adapters.find((a) => a.name === 'gemini')?.set_up).toBe(false);
    const active = await h.db.sql<{ capability: string; version: string }[]>`
      SELECT capability::text AS capability, version FROM ai_prompts WHERE active`;
    expect(view.active_prompts).toEqual(
      Object.fromEntries(active.map((a) => [a.capability, a.version])),
    );
    expect(view.pickup.worker).toBe('every_job');
    const text = JSON.stringify(res.body);
    for (const word of ['API_KEY', 'sk-', 'FAL_KEY', 'secret']) expect(text).not.toContain(word);
    await get(sup, '/settings').expect(200);
    expect(code((await get(support, '/settings').expect(403)).body).code).toBe(
      'STAFF_ROLE_REQUIRED',
    );
  });
});

describe('POST /admin/ai/settings (ARD 13 extension)', () => {
  it('Ops cannot write (403); a write needs a reason', async () => {
    expect(code((await reason(post(ops, { kill_switch: false })).expect(403)).body).code).toBe(
      'STAFF_ROLE_REQUIRED',
    );
    await post(sup, { kill_switch: false }).expect(400);
  });

  it('switches a route with before and after in the audit row, and the next read sees it', async () => {
    // Warm the cache, then change: the read after the write must not be the cached value.
    await h.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema);
    const prior = (await h.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema)).room_edit;
    await reason(
      post(sup, {
        routes: {
          room_edit: {
            primary: 'gemini',
            model_id: 'gemini-nano-banana-2.1',
            region: 'global',
            fallback: null,
          },
        },
        allow_not_set_up: ['gemini'],
      }),
    ).expect(204);
    const after = await h.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema);
    expect(after.room_edit).toEqual({
      primary: 'gemini',
      model_id: 'gemini-nano-banana-2.1',
      region: 'global',
    });
    // Other capabilities keep their routes.
    expect(after.room_analysis).toBeDefined();
    const audit = await lastAudit();
    expect((audit.before['ai.routes'] as Record<string, unknown>).room_edit).toEqual(
      prior ?? undefined,
    );
    expect((audit.after['ai.routes'] as Record<string, unknown>).room_edit).toMatchObject({
      primary: 'gemini',
    });
    const [r] = await h.db.sql<{ reason: string | null }[]>`
      SELECT reason FROM audit_log WHERE action = 'ai.settings_update' ORDER BY created_at DESC LIMIT 1`;
    expect(r!.reason).toBe('Provider outage drill');
  });

  it('refuses a provider with no adapter unless allow_not_set_up names it, and an unsafe model id', async () => {
    const res = await reason(
      post(sup, {
        routes: { room_edit: { primary: 'gemini', model_id: 'm-1', region: 'global' } },
      }),
    ).expect(400);
    expect(code(res.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: { 'routes.room_edit.primary': 'provider_not_set_up' } },
    });
    await reason(
      post(sup, {
        routes: { room_edit: { primary: 'nobody', model_id: 'm-1', region: 'global' } },
        allow_not_set_up: ['nobody'],
      }),
    ).expect(400);
    await reason(
      post(sup, {
        routes: { room_edit: { primary: 'fake', model_id: 'm 1; drop', region: 'global' } },
      }),
    ).expect(400);
    await reason(
      post(sup, {
        routes: { room_edit: { primary: 'fake', model_id: 'fake-image-1', region: 'local' } },
      }),
    ).expect(204);
  });

  it('merges provider and capability switches', async () => {
    await reason(
      post(sup, { providers: { gemini: { enabled: false } }, capabilities: { room_edit: true } }),
    ).expect(204);
    const providers = await h.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema);
    expect(providers.gemini).toEqual({ enabled: false });
    expect(providers.fake).toBeDefined();
    const caps = await h.settings.getOptional(
      SETTING.aiCapabilities.key,
      SETTING.aiCapabilities.schema,
    );
    expect(caps?.room_edit).toBe(true);
    expect(caps).toHaveProperty('room_analysis');
    await reason(post(sup, { providers: { 'made-up': { enabled: true } } })).expect(400);
  });

  it('activates another prompt version (one active per capability) and refuses an unknown one', async () => {
    const versions = AdminAiPromptList.parse(
      (await get(ops, '/prompts?capability=room_redesign').expect(200)).body,
    ).data;
    expect(versions.length).toBeGreaterThan(1);
    expect(versions.every((v) => v.capability === 'room_redesign')).toBe(true);
    const [first, other] = [versions[0]!, versions[1]!];
    await reason(
      post(sup, { prompt_activation: { capability: 'room_redesign', version: first.version } }),
    ).expect(204);
    const current = first;
    await reason(
      post(sup, { prompt_activation: { capability: 'room_redesign', version: other.version } }),
    ).expect(204);
    const active = await h.db.sql<{ version: string }[]>`
      SELECT version FROM ai_prompts WHERE capability = 'room_redesign' AND active`;
    expect(active.map((a) => a.version)).toEqual([other.version]);
    const audit = await lastAudit();
    expect(audit.before.prompt_activation).toEqual({
      capability: 'room_redesign',
      version: current.version,
    });
    expect(audit.after.prompt_activation).toEqual({
      capability: 'room_redesign',
      version: other.version,
    });
    const res = await reason(
      post(sup, { prompt_activation: { capability: 'room_redesign', version: 'z9' } }),
    ).expect(400);
    expect(code(res.body).details).toMatchObject({
      fields: { 'prompt_activation.version': 'prompt_version_unknown' },
    });
    // The failed write changed nothing.
    const still = await h.db.sql<{ version: string }[]>`
      SELECT version FROM ai_prompts WHERE capability = 'room_redesign' AND active`;
    expect(still.map((a) => a.version)).toEqual([other.version]);
    await reason(
      post(sup, { prompt_activation: { capability: 'room_redesign', version: current.version } }),
    ).expect(204);
    await get(support, '/prompts').expect(403);
  });
});

describe('GET /admin/ai/runs/:id', () => {
  it('shows the events timeline with request ids; params only with a reason, audited', async () => {
    const id = await run({
      capability: 'room_redesign',
      status: 'done',
      latency: 900,
      at: new Date().toISOString(),
    });
    const rid = randomUUID();
    await h.db.sql`
      INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, provider, latency_ms, detail)
      VALUES (${id}, 'resolving', now() - interval '2 seconds', now() - interval '1 second', 'ok', 'fake', 10,
              ${JSON.stringify({ request_id: rid, signed_url: 'https://x', instruction: 'member words', n: 1 })}::jsonb),
             (${id}, 'storing', now() - interval '1 second', now(), 'ok', null, 5,
              ${JSON.stringify({ request_id: rid })}::jsonb)`;
    const out = await output(id, 0, true);
    const res = await get(ops, `/runs/${id}`).expect(200);
    const d = AdminAiRunDetail.parse(res.body);
    expect(d.request_id).toBe(rid);
    expect(d.events.map((e) => [e.step, e.request_id])).toEqual([
      ['resolving', rid],
      ['storing', rid],
    ]);
    expect(d.events[0]!.detail).toEqual({ n: 1 });
    expect(d.params).toBeNull();
    expect(d.param_keys).toEqual(['brief', 'concepts']);
    expect(d.outputs).toEqual([
      expect.objectContaining({
        id: out.id,
        file_id: out.fileId,
        kept: true,
        moderation_status: 'pending',
      }),
    ]);
    expect(JSON.stringify(res.body)).not.toContain('member words');
    expect(JSON.stringify(res.body)).not.toContain('Warm teak');

    await get(ops, `/runs/${id}?include=params`).expect(400);
    const withParams = AdminAiRunDetail.parse(
      (
        await get(ops, `/runs/${id}?include=params`)
          .set('X-Access-Reason', encodeURIComponent('Support ticket 12'))
          .expect(200)
      ).body,
    );
    expect(withParams.params).toMatchObject({ brief: 'Warm teak living room' });
    const [a] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai.read_params' AND entity_id = ${id}`;
    expect(a!.n).toBe(1);
  });

  it('answers 404 for an unknown or malformed id, and 403 to Support', async () => {
    expect(code((await get(ops, `/runs/${randomUUID()}`).expect(404)).body).code).toBe('NOT_FOUND');
    await get(ops, '/runs/not-a-uuid').expect(404);
    await get(support, `/runs/${randomUUID()}`).expect(403);
  });
});

describe('GET /admin/ai/metrics', () => {
  it('computes p50, p95, failure, retry and cost per accepted image from the run tables', async () => {
    const at = '2026-01-10T08:00:00Z';
    const r1 = await run({
      capability: 'room_redesign',
      status: 'done',
      latency: 1000,
      cost: 100,
      at,
    });
    const r2 = await run({
      capability: 'room_redesign',
      status: 'done',
      latency: 2000,
      attempt: 2,
      cost: 300,
      at: '2026-01-11T08:00:00Z',
    });
    await run({
      capability: 'room_redesign',
      status: 'failed',
      latency: 3000,
      error: 'PROVIDER_TIMEOUT',
      at,
    });
    await run({ capability: 'room_analysis', status: 'failed', latency: 4000, attempt: 3, at });
    await run({ capability: 'room_analysis', status: 'cancelled', attempt: 0, at });
    await output(r1, 0, true);
    await output(r1, 1, false);
    const o3 = await output(r2, 0, false);
    // o3 becomes a version that was exported: accepted although not kept.
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type, kind) VALUES (${userId}, 'Metrics', 'living', 'workspace')
      RETURNING id`;
    const [v] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id)
      VALUES (${p!.id}, ${userId}, 1, 'ai_redesign', ${o3.fileId}, ${o3.fileId}, true, ${r2}) RETURNING id`;
    await h.db.sql`
      INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id) VALUES (${v!.id}, ${p!.id}, ${userId})`;

    const all = AdminAiMetrics.parse(
      (await get(ops, '/metrics?from=2026-01-01&to=2026-01-31').expect(200)).body,
    );
    expect(all.totals).toEqual({
      runs: 5,
      failed: 2,
      failure_rate: 0.5,
      retried: 2,
      retry_rate: 0.5,
    });
    expect(all.failures).toEqual([
      { error_code: 'PROVIDER_TIMEOUT', runs: 1, share: 0.5 },
      { error_code: 'unknown', runs: 1, share: 0.5 },
    ]);
    expect(all.runs_per_day).toEqual([
      { day: '2026-01-10', runs: 4 },
      { day: '2026-01-11', runs: 1 },
    ]);
    expect(all.images).toMatchObject({
      image_cost_paise: 400,
      outputs: 3,
      accepted: 2,
      cost_per_accepted_paise: 200,
    });
    const redesign = all.latency.find((l) => l.capability === 'room_redesign')!;
    expect(redesign).toMatchObject({ provider: 'fake', runs: 3, p50_ms: 2000 });
    expect(redesign.p95_ms).toBeCloseTo(2900, 6);

    const only = AdminAiMetrics.parse(
      (
        await get(ops, '/metrics?from=2026-01-01&to=2026-01-31&capability=room_analysis').expect(
          200,
        )
      ).body,
    );
    expect(only.totals.runs).toBe(2);
    expect(only.images.cost_per_accepted_paise).toBeNull();
    await get(ops, '/metrics?from=2026-02-01&to=2026-01-01').expect(400);
    await get(support, '/metrics').expect(403);
    // The default window ends today.
    const today = AdminAiMetrics.parse((await get(sup, '/metrics').expect(200)).body);
    expect(today.to).toBe(new Date().toISOString().slice(0, 10));
  });
});

describe('AI3-05 workflow context switch (ai.workflows.context)', () => {
  it('shows the seeded switch off, replaces it with an audit row, and refuses a bad value', async () => {
    const view = (await get(sup, '/settings').expect(200)).body as Record<string, unknown>;
    expect(view.workflow_context).toEqual({ enabled: false, capabilities: [] });
    const next = { enabled: true, capabilities: ['design_turn', 'moodboard'] };
    await reason(post(sup, { workflow_context: next })).expect(204);
    const [row] = await h.db.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'ai.workflows.context'`;
    expect(row!.value).toEqual(next);
    const audit = await lastAudit();
    expect(audit.before['ai.workflows.context']).toEqual({ enabled: false, capabilities: [] });
    expect(audit.after['ai.workflows.context']).toEqual(next);
    await reason(
      post(sup, { workflow_context: { enabled: true, capabilities: ['room_redesign'] } }),
    ).expect(400);
    await reason(post(sup, { workflow_context: { enabled: false, capabilities: [] } })).expect(204);
  });
});
