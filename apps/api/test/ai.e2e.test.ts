import { randomUUID } from 'node:crypto';
import { AdminAiRunList, AiRun, AiRunList, AiStatus } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserActor } from '../src/common/access/current-user.decorator';
import { AiContextService } from '../src/modules/ai/context.service';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { staffSession } from './staff-session';

/**
 * MB-8 AI platform (prompt 09 section 12) against the real database and Valkey, with the fake
 * adapter only (OD-02 and OD-03 unsigned, D-MB8-01). `createRun()` is exercised directly: no MB-8
 * route creates a run.
 */

let h: Harness;
let gateway: AiGatewayService;
let context: AiContextService;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let aiNoticeId: string;
let staffCookie: string;
const ORIGIN = 'http://admin.localhost:3000';

const server = () => h.app.getHttpServer();
const actor = (userId: string) => ({ kind: 'user', userId }) as unknown as UserActor;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const dropSetting = (key: string) => h.db.sql`DELETE FROM settings WHERE key = ${key}`;
const flag = (enabled: boolean) => setting('features.ai', { enabled });
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const consent = (token: string, action: 'given' | 'withdrawn') =>
  request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ action, consents: [{ notice_id: aiNoticeId, purposes: ['ai_processing'] }] });
const code = (err: unknown) => (err as { code?: string }).code;
const clearRuns = () => h.db.sql`DELETE FROM ai_runs`;

async function finishRun(runId: string, cost = 0) {
  await h.db
    .sql`UPDATE ai_runs SET status = 'done', finished_at = now(), cost_paise = ${cost} WHERE id = ${runId}`;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  gateway = h.app.get(AiGatewayService);
  context = h.app.get(AiContextService);
  const member = memberFactory(h, '9877');
  ho = await member('Priya Mehta', 'homeowner');
  other = await member('Asha Verma', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNoticeId = n!.id;
  staffCookie = await staffSession(h, 'ops-ai@tatva.test', 'super_admin');
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await clearRuns();
  // TB-2 (D-TB-10): the runs here need their capability switches on.
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: true,
    room_redesign: true,
    moodboard: true,
  });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await dropSetting('ai.limits');
  await dropSetting('ai.envelope_paise_month');
});

describe('flag off (AC-1)', () => {
  it('status answers enabled false; every other AI route answers 503 AI_DISABLED', async () => {
    await flag(false);
    const status = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(status.enabled).toBe(false);
    expect(status.capabilities.room_analysis?.enabled).toBe(false);
    const res = await get(ho.token, '/api/v1/ai/runs').expect(503);
    expect(res.body.error.code).toBe('AI_DISABLED');
    await get(ho.token, `/api/v1/ai/runs/${randomUUID()}`).expect(503);
    await expect(
      gateway.createRun(actor(ho.userId), { capability: 'room_analysis', inputFileIds: [] }),
    ).rejects.toMatchObject({ code: 'AI_DISABLED' });
  });

  it('the AI notice cannot be consented to while the area is off', async () => {
    await flag(false);
    const res = await consent(ho.token, 'given');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOTICE_NOT_CURRENT');
  });
});

describe('consent and the gateway (AC-2, AC-3, AC-4)', () => {
  beforeAll(async () => {
    await flag(true);
  });

  it('no run without a current ai_processing consent; status reports consent required', async () => {
    await flag(true);
    const before = AiStatus.parse((await get(other.token, '/api/v1/ai/status').expect(200)).body);
    expect(before.consent.required).toBe(true);
    expect(before.consent.notice_version).toBe('ai-processing-0');
    await expect(
      gateway.createRun(actor(other.userId), { capability: 'room_analysis', inputFileIds: [] }),
    ).rejects.toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
  });

  it('consent given allows a run; the run row carries provenance and data_left_india false for local', async () => {
    await flag(true);
    await consent(ho.token, 'given').expect(201);
    const status = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(status.consent.required).toBe(false);
    expect(status.data_processing_regions).toEqual(['local']);
    const run = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      userText: 'Call me on 98765 43210 about a calm room',
    });
    expect(run.replayed).toBe(false);
    const [row] = await h.db.sql<
      {
        provider: string;
        region: string;
        data_left_india: boolean;
        consent_version: string;
        params: Record<string, unknown>;
        status: string;
      }[]
    >`
      SELECT provider, region, data_left_india, consent_version, params, status FROM ai_runs WHERE id = ${run.runId}`;
    expect(row).toMatchObject({
      provider: 'fake',
      region: 'local',
      data_left_india: false,
      consent_version: 'ai-processing-0',
      status: 'queued',
    });
    expect(JSON.stringify(row!.params)).not.toContain('98765');
  });

  it('the same inputs within 10 minutes replay the run; a second different run is 409 while one is active', async () => {
    await flag(true);
    const a = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      params: { room: 'living' },
    });
    const again = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      params: { room: 'living' },
    });
    expect(again).toEqual({ runId: a.runId, replayed: true });
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'design_brief',
        inputFileIds: [],
        params: { room: 'kitchen' },
      }),
    ).rejects.toMatchObject({ code: 'AI_RUN_IN_PROGRESS' });
  });

  it('limit low and limit reached use ai.limits only when it exists (OD-08)', async () => {
    await flag(true);
    const without = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(without.capabilities.design_brief?.remaining).toBeUndefined();
    await setting('ai.limits', { design_brief: { count: 3, period_days: 30, warn_at: 2 } });
    const used = await gateway.usedInPeriod(ho.userId, 'design_brief', 30);
    await h.db.sql`INSERT INTO ai_usage (user_id, capability, period_start, count)
                   VALUES (${ho.userId}, 'design_brief', ${used.periodStart.toISOString().slice(0, 10)}::date, 1)
                   ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = 1`;
    const low = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(low.capabilities.design_brief).toMatchObject({ remaining: 2, warn_at: 2 });
    await h.db
      .sql`UPDATE ai_usage SET count = 3 WHERE user_id = ${ho.userId} AND capability = 'design_brief'`;
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'design_brief',
        inputFileIds: [],
        params: { n: 1 },
      }),
    ).rejects.toMatchObject({ code: 'AI_LIMIT_REACHED' });
    await h.db.sql`DELETE FROM ai_usage WHERE user_id = ${ho.userId}`;
  });

  it('the monthly envelope, the kill switch and a paused capability each pause the area', async () => {
    await flag(true);
    const r = await gateway.createRun(actor(ho.userId), {
      capability: 'moodboard',
      inputFileIds: [],
      params: { e: 1 },
    });
    await finishRun(r.runId, 500);
    await setting('ai.envelope_paise_month', 400);
    const paused = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(paused.paused).toBe(true);
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'moodboard',
        inputFileIds: [],
        params: { e: 2 },
      }),
    ).rejects.toMatchObject({ code: 'AI_DISABLED' });
    await dropSetting('ai.envelope_paise_month');
    await setting('ai.kill_switch', true);
    expect(
      code(
        await gateway
          .createRun(actor(ho.userId), {
            capability: 'moodboard',
            inputFileIds: [],
            params: { e: 3 },
          })
          .catch((e: unknown) => e),
      ),
    ).toBe('AI_DISABLED');
    await setting('ai.kill_switch', false);
    await setting('ai.paused_capabilities', ['moodboard']);
    expect(
      code(
        await gateway
          .createRun(actor(ho.userId), {
            capability: 'moodboard',
            inputFileIds: [],
            params: { e: 4 },
          })
          .catch((e: unknown) => e),
      ),
    ).toBe('AI_DISABLED');
    const s = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(s.capabilities.moodboard?.enabled).toBe(false);
  });

  it('withdrawal stops new runs', async () => {
    await flag(true);
    await consent(ho.token, 'withdrawn').expect(201);
    await expect(
      gateway.createRun(actor(ho.userId), { capability: 'room_analysis', inputFileIds: [] }),
    ).rejects.toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
    await consent(ho.token, 'given').expect(201);
  });

  it('an input file that is not the caller own clean file is 404', async () => {
    await flag(true);
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'room_analysis',
        inputFileIds: [randomUUID()],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('runs: reads and owner actions (A24)', () => {
  let runId: string;
  let outputId: string;

  beforeEach(async () => {
    await flag(true);
    const r = await gateway.createRun(actor(ho.userId), {
      capability: 'design_brief',
      inputFileIds: [],
      params: { t: randomUUID() },
    });
    runId = r.runId;
    const [o] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index) VALUES (${runId}, 0) RETURNING id`;
    outputId = o!.id;
  });

  it('lists and gets own runs; another member gets 404 AI_RUN_NOT_FOUND', async () => {
    const list = AiRunList.parse((await get(ho.token, '/api/v1/ai/runs').expect(200)).body);
    expect(list.data[0]?.id).toBe(runId);
    const run = AiRun.parse((await get(ho.token, `/api/v1/ai/runs/${runId}`).expect(200)).body);
    expect(run.provenance).toMatchObject({
      provider: 'fake',
      region: 'local',
      data_left_india: false,
    });
    const miss = await get(other.token, `/api/v1/ai/runs/${runId}`).expect(404);
    expect(miss.body.error.code).toBe('AI_RUN_NOT_FOUND');
    await get(ho.token, '/api/v1/ai/runs/not-a-uuid').expect(404);
    const others = AiRunList.parse((await get(other.token, '/api/v1/ai/runs').expect(200)).body);
    expect(others.data).toEqual([]);
  });

  it('cancel answers 202 while active and 409 once finished', async () => {
    await request(server())
      .post(`/api/v1/ai/runs/${runId}/cancel`)
      .set(bearer(ho.token))
      .expect(202);
    const [row] = await h.db.sql<
      { cancel_requested_at: Date | null }[]
    >`SELECT cancel_requested_at FROM ai_runs WHERE id = ${runId}`;
    expect(row!.cancel_requested_at).not.toBeNull();
    await finishRun(runId);
    const res = await request(server())
      .post(`/api/v1/ai/runs/${runId}/cancel`)
      .set(bearer(ho.token))
      .expect(409);
    expect(res.body.error.code).toBe('AI_RUN_NOT_CANCELLABLE');
    await request(server())
      .post(`/api/v1/ai/runs/${runId}/cancel`)
      .set(bearer(other.token))
      .expect(404);
  });

  it('PATCH an output keeps it and records feedback; delete soft-deletes and hides the run', async () => {
    const patched = await request(server())
      .patch(`/api/v1/ai/runs/${runId}/outputs/${outputId}`)
      .set(bearer(ho.token))
      .send({ kept: true, feedback: 'liked' })
      .expect(200);
    expect(patched.body).toMatchObject({ kept: true, feedback: 'liked' });
    await request(server())
      .patch(`/api/v1/ai/runs/${runId}/outputs/${outputId}`)
      .set(bearer(other.token))
      .send({ kept: true })
      .expect(404);
    await request(server()).delete(`/api/v1/ai/runs/${runId}`).set(bearer(other.token)).expect(404);
    await request(server()).delete(`/api/v1/ai/runs/${runId}`).set(bearer(ho.token)).expect(204);
    await get(ho.token, `/api/v1/ai/runs/${runId}`).expect(404);
  });

  it('share validates; a brief that has not finished cannot be sent yet (TB-3; no 501 anywhere)', async () => {
    // TB-3 made share live for a done design brief (ai-share.e2e); this run is still queued.
    const res = await request(server())
      .post(`/api/v1/ai/runs/${runId}/share`)
      .set(bearer(ho.token))
      .send({ conversation_id: randomUUID(), output_id: outputId })
      .expect(409);
    expect(res.body.error).toMatchObject({ code: 'INVALID_STATE' });
    await request(server())
      .post(`/api/v1/ai/runs/${runId}/share`)
      .set(bearer(ho.token))
      .send({})
      .expect(400);
  });

  it('the owner reports an output through the P10 reports model; it is never auto-held', async () => {
    const res = await request(server())
      .post(`/api/v1/ai/runs/${runId}/report`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ output_id: outputId, reason: 'inappropriate' });
    expect(res.status).toBe(201);
    const [rep] = await h.db.sql<
      { target_type: string }[]
    >`SELECT target_type::text FROM reports WHERE target_id = ${outputId}`;
    expect(rep!.target_type).toBe('ai_output');
    await request(server())
      .post(`/api/v1/ai/runs/${runId}/report`)
      .set(bearer(other.token))
      .set('Idempotency-Key', randomUUID())
      .send({ output_id: outputId, reason: 'other', note: 'x' })
      .expect(404);
  });
});

describe('staff (C.5)', () => {
  it('lists provenance; the output needs X-Access-Reason and writes an audit row', async () => {
    await flag(true);
    await gateway.createRun(actor(ho.userId), {
      capability: 'room_analysis',
      inputFileIds: [],
      params: { s: 1 },
    });
    const list = AdminAiRunList.parse(
      (await request(server()).get('/api/v1/admin/ai/runs').set('Cookie', staffCookie).expect(200))
        .body,
    );
    expect(list.data[0]).toMatchObject({ provider: 'fake', region: 'local', cost_paise: 0 });
    expect(list.data[0]).not.toHaveProperty('output');
    await request(server())
      .get('/api/v1/admin/ai/runs?include=output')
      .set('Cookie', staffCookie)
      .expect(400);
    await request(server())
      .get('/api/v1/admin/ai/runs?include=output')
      .set('Cookie', staffCookie)
      .set('X-Access-Reason', encodeURIComponent('Report review R-1'))
      .expect(200);
    const [audit] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai.read_output'`;
    expect(audit!.n).toBe(1);
  });

  it('G-25 gap: narrows runs by capability, provider, date and data left India', async () => {
    await flag(true);
    await gateway.createRun(actor(ho.userId), {
      capability: 'room_analysis',
      inputFileIds: [],
      params: { s: 2 },
    });
    const list = async (q: string) =>
      AdminAiRunList.parse(
        (
          await request(server())
            .get(`/api/v1/admin/ai/runs?${q}`)
            .set('Cookie', staffCookie)
            .expect(200)
        ).body,
      ).data;
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    expect(
      (await list('capability=room_analysis')).every((r) => r.capability === 'room_analysis'),
    ).toBe(true);
    expect((await list('provider=fake')).length).toBeGreaterThan(0);
    expect(await list('provider=nobody')).toEqual([]);
    expect((await list(`from=${today}&to=${today}`)).length).toBeGreaterThan(0);
    expect(await list('to=2000-01-01')).toEqual([]);
    expect((await list('left_india=no')).every((r) => r.data_left_india === false)).toBe(true);
    await request(server())
      .get('/api/v1/admin/ai/runs?from=yesterday')
      .set('Cookie', staffCookie)
      .expect(400);
  });

  it('a super admin sets the kill switch with a reason; the member status reads paused', async () => {
    await flag(true);
    await request(server())
      .post('/api/v1/admin/ai/settings')
      .set('Cookie', staffCookie)
      .set('Origin', ORIGIN)
      .set('X-Action-Reason', encodeURIComponent('Provider outage'))
      .send({ kill_switch: true })
      .expect(204);
    h.settings.invalidate();
    const s = AiStatus.parse((await get(ho.token, '/api/v1/ai/status').expect(200)).body);
    expect(s.paused).toBe(true);
    await setting('ai.kill_switch', false);
  });
});

describe('board context serialiser (AC-11)', () => {
  it('sends confirmed tags and merged colours, never note text unless included; another board is 404', async () => {
    await setting('features.boards', { enabled: true });
    const [b] = await h.db.sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${ho.userId}, 'Living') RETURNING id`;
    const boardId = b!.id;
    const [note] = await h.db.sql<{ id: string }[]>`
      INSERT INTO board_items (board_id, kind, note_text, added_by_user_id) VALUES (${boardId}, 'note', 'Grandma visits often', ${ho.userId}) RETURNING id`;
    const [sw] = await h.db.sql<{ id: string }[]>`
      INSERT INTO board_items (board_id, kind, swatch, added_by_user_id) VALUES (${boardId}, 'colour_swatch', ${JSON.stringify({ hex: '#7d5d2e', name: 'Bronze' })}::jsonb, ${ho.userId}) RETURNING id`;
    const ctx = await context.serialiseBoardContext(boardId, [note!.id, sw!.id], ho.userId);
    expect(ctx.items.find((i) => i.kind === 'note')).toEqual({ kind: 'note', file_id: null });
    expect(JSON.stringify(ctx)).not.toContain('Grandma');
    const withNotes = await context.serialiseBoardContext(boardId, [note!.id], ho.userId, {
      includeNotes: true,
    });
    expect(withNotes.items[0]?.note_text).toBe('Grandma visits often');
    await expect(
      context.serialiseBoardContext(boardId, [note!.id], other.userId),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      context.serialiseBoardContext(boardId, [randomUUID()], ho.userId),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('prompt version (TB-2, D-TB-15)', () => {
  it('records the active prompt, never a newer inactive one (seed 020 p1 rows are inactive)', async () => {
    await flag(true);
    await consent(ho.token, 'given').expect(201);
    const p1 = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_prompts WHERE version = 'p1' AND NOT active`;
    // Seed 020's four rows, seed 028's design_assistant row (TB-9, D-TB-68), seed 029's three
    // professional rows (TB-11, D-TB-100), seed 034's four Studio rows (DS-042, D-DS-200) and
    // seed 061's spatial_explain row (SI-008) and seed 063's design_spec p1 (ARD 06, inactive per
    // D-TB-15; count found stale and fixed by ARD 07, 24 Nov 2026), seed 065's reference_analysis p1
    // (ARD 08, inactive), and G-11's seed 073 five inactive image rows (room_edit and the four image
    // capabilities), and AI3-09's seed 106 furniture_spec p1 (inactive), and AHS-P02.7's seed 120
    // part_model p1 (inactive).
    expect(p1[0]!.n).toBe(22);
    const first = await gateway.createRun(actor(ho.userId), {
      capability: 'moodboard',
      inputFileIds: [],
      userText: 'A prompt-version check with no active prompt',
    });
    const [a] = await h.db.sql<{ prompt_version: string }[]>`
      SELECT prompt_version FROM ai_runs WHERE id = ${first.runId}`;
    expect(a!.prompt_version).toBe('0.0.0-skeleton');
    await finishRun(first.runId);

    await h.db
      .sql`UPDATE ai_prompts SET active = true WHERE capability = 'moodboard' AND version = '0.0.0-skeleton'`;
    try {
      const second = await gateway.createRun(actor(ho.userId), {
        capability: 'moodboard',
        inputFileIds: [],
        userText: 'A prompt-version check with an active older prompt',
      });
      const [b] = await h.db.sql<{ prompt_version: string }[]>`
        SELECT prompt_version FROM ai_runs WHERE id = ${second.runId}`;
      expect(b!.prompt_version).toBe('0.0.0-skeleton');
    } finally {
      await h.db
        .sql`UPDATE ai_prompts SET active = false WHERE capability = 'moodboard' AND version = '0.0.0-skeleton'`;
    }
  });
});
