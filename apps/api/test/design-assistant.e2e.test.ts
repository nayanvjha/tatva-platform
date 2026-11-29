import { randomUUID } from 'node:crypto';
import {
  AiRun,
  AiStatus,
  AssistantLayoutsResult,
  AssistantSession,
  AssistantTurnResult,
  DesignProjectV2,
  ErrorEnvelope,
  type DesignSceneAny,
} from '@tatva/contracts';
import { ASSISTANT_FALLBACK_REPLY } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_PLANT } from '../src/modules/design/assistant-turn';
import { ASSISTANT_ROOMS, type AssistantRoomName } from './assistant-rooms';
import { FAKE_FALLBACK_MODEL, runsOf, useFallbackRoute } from './fallback-route';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * TB-9 design assistant routes (TB9.2; D-TB-68 to D-TB-81) against the real database, the real
 * gateway preflight and the fake adapter run inline: consent, switches, owner only, the turn cap,
 * idempotent turns, clashes before layouts, a turn never moving a saved piece (AC-05), reporting
 * a turn, the policy block, start over, and usage recorded on the run.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let fresh: { token: string; userId: string };

const BASE = '/api/v1/design';
const V2 = { 'x-tatva-scene-versions': '1,2' };
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const CAPS_ON = {
  room_analysis: false,
  design_brief: false,
  room_redesign: false,
  moodboard: false,
  design_assistant: true,
};

const turn = (token: string, id: string, text: string, clientTurnId = randomUUID()) =>
  request(server())
    .post(`${BASE}/projects/${id}/assistant/turns`)
    .set(bearer(token))
    .set(V2)
    .send({ text, client_turn_id: clientTurnId });
const layouts = (token: string, id: string, body: object = {}) =>
  request(server())
    .post(`${BASE}/projects/${id}/assistant/layouts`)
    .set(bearer(token))
    .set(V2)
    .send(body);
const session = (token: string, id: string) =>
  request(server()).get(`${BASE}/projects/${id}/assistant`).set(bearer(token)).set(V2);

async function project(room: AssistantRoomName, token = ho.token): Promise<string> {
  const scene: DesignSceneAny = ASSISTANT_ROOMS[room]();
  const res = await request(server())
    .post(`${BASE}/projects`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ title: 'Room', room_type: scene.room.room_type })
    .expect(201);
  const id = res.body.id as string;
  await request(server())
    .put(`${BASE}/projects/${id}/scene`)
    .set(bearer(token))
    .set(V2)
    .send({ base_version: 0, scene })
    .expect(200);
  return id;
}

/** A simulated model answer through the fake's test hook (local and test only). */
const plant = (step: unknown) => `Say it${FAKE_PLANT}${JSON.stringify(step)}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  const member = memberFactory(h, '9893');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  fresh = await member('Sana Qureshi', 'homeowner');
  await setting('features.design_studio', { enabled: true });
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', CAPS_ON);
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  for (const p of [ho, other]) {
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(p.token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect(201);
  }
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.design_studio', { enabled: true });
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', CAPS_ON);
  await setting('ai.kill_switch', false);
  await setting('ai.limits', { design_assistant: { count: 60, period_days: 7, warn_at: 50 } });
  await h.db.sql`DELETE FROM ai_usage`;
});

describe('access (D-TB-79)', () => {
  it('answers an empty session in intake, then 404 for another member, either switch off', async () => {
    const id = await project('bedroom_3600');
    const s = AssistantSession.parse((await session(ho.token, id).expect(200)).body);
    expect(s).toMatchObject({ project_id: id, state: 'intake', turns: [], version: 0 });
    expect(code((await session(other.token, id).expect(404)).body)).toBe(
      'DESIGN_PROJECT_NOT_FOUND',
    );
    expect(code((await turn(other.token, id, 'A bedroom').expect(404)).body)).toBe(
      'DESIGN_PROJECT_NOT_FOUND',
    );
    await layouts(other.token, id).expect(404);
    await request(server())
      .delete(`${BASE}/projects/${id}/assistant`)
      .set(bearer(other.token))
      .expect(404);

    await setting('ai.capabilities', { ...CAPS_ON, design_assistant: false });
    await session(ho.token, id).expect(404);
    await turn(ho.token, id, 'A bedroom').expect(404);
    await layouts(ho.token, id, { anyway: true }).expect(404);
    await setting('ai.capabilities', { ...CAPS_ON, design_assistant: undefined });
    await session(ho.token, id).expect(404);
    await setting('ai.capabilities', CAPS_ON);
    await setting('features.design_studio', { enabled: false });
    await session(ho.token, id).expect(404);
    await turn(ho.token, id, 'A bedroom').expect(404);
  });

  it('refuses a turn without AI consent (403) and with features.ai off (503), with no run', async () => {
    const id = await project('bedroom_3600', fresh.token);
    expect(code((await turn(fresh.token, id, 'A bedroom').expect(403)).body)).toBe(
      'AI_CONSENT_REQUIRED',
    );
    await setting('features.ai', { enabled: false });
    const mine = await project('bedroom_3600');
    expect(code((await turn(ho.token, mine, 'A bedroom').expect(503)).body)).toBe('AI_DISABLED');
    const [runs] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE capability = 'design_assistant'
         AND params ->> 'project_id' IN (${id}, ${mine})`;
    expect(runs!.n).toBe(0);
  });

  it('refuses a bad body', async () => {
    const id = await project('bedroom_3600');
    await turn(ho.token, id, '').expect(400);
    await request(server())
      .post(`${BASE}/projects/${id}/assistant/turns`)
      .set(bearer(ho.token))
      .send({ text: 'hi', client_turn_id: 'nope' })
      .expect(400);
    await layouts(ho.token, id, { anyway: 'yes' }).expect(400);
  });
});

describe('turns (D-TB-70, D-TB-71)', () => {
  it('runs a turn inline: the brief, the state, the run with tokens and the usage count', async () => {
    const id = await project('bedroom_3600');
    const r = AssistantTurnResult.parse(
      (
        await turn(
          ho.token,
          id,
          'A master bedroom for two with a queen bed and a wardrobe.',
        ).expect(200)
      ).body,
    );
    expect(r.turn).toMatchObject({ state_after: 'ready', blocked: null, intent: 'continue' });
    expect(r.turn.tools).toEqual(['get_project_state', 'update_brief', 'check_conflicts']);
    expect(r.session.brief).toMatchObject({
      room_use: 'master_bedroom',
      people: 2,
      wants: { bed_size: 'queen', wardrobe: true },
    });
    expect(r.session).toMatchObject({ state: 'ready', version: 1 });
    const [run] = await h.db.sql<
      {
        status: string;
        provider: string;
        tokens_in: number;
        tokens_out: number;
        cost_paise: number;
        latency_ms: number;
        params: Record<string, unknown>;
      }[]
    >`SELECT status, provider, tokens_in, tokens_out, cost_paise, latency_ms, params FROM ai_runs WHERE id = ${r.turn.run_id}`;
    expect(run).toMatchObject({ status: 'done', provider: 'fake', cost_paise: 0 });
    expect(run!.tokens_in).toBeGreaterThan(0);
    expect(run!.tokens_out).toBeGreaterThan(0);
    expect(run!.latency_ms).toBeGreaterThanOrEqual(0);
    expect(run!.params).toMatchObject({ project_id: id, client_turn_id: r.turn.client_turn_id });
    const [usage] = await h.db.sql<{ count: number }[]>`
      SELECT count FROM ai_usage WHERE user_id = ${ho.userId} AND capability = 'design_assistant'`;
    expect(usage!.count).toBe(1);
    // The run reads back through the member's AI history (provenance from the run row).
    const read = AiRun.parse(
      (
        await request(server())
          .get(`/api/v1/ai/runs/${r.turn.run_id}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(read.capability).toBe('design_assistant');
    expect(read.outputs).toHaveLength(1);
  });

  it('W0.05 AC-06: the primary fails, the fallback answers through callCapability, one run names it', async () => {
    const id = await project('bedroom_3600');
    const before = (await runsOf(h, ho.userId, 'design_assistant')).length;
    const restore = await useFallbackRoute(h, 'design_assistant');
    try {
      const r = AssistantTurnResult.parse(
        (await turn(ho.token, id, 'A bedroom with a queen bed and a wardrobe.').expect(200)).body,
      );
      const runs = await runsOf(h, ho.userId, 'design_assistant');
      expect(runs).toHaveLength(before + 1);
      expect(runs[0]).toMatchObject({
        id: r.turn.run_id,
        status: 'done',
        answered_model: FAKE_FALLBACK_MODEL,
      });
    } finally {
      await restore();
    }
  });

  it('is idempotent on client_turn_id: the stored turn, no second run, no second count', async () => {
    const id = await project('bedroom_3600');
    const key = randomUUID();
    const a = AssistantTurnResult.parse(
      (await turn(ho.token, id, 'A study with a desk', key).expect(200)).body,
    );
    const b = AssistantTurnResult.parse(
      (await turn(ho.token, id, 'A study with a desk', key).expect(200)).body,
    );
    expect(b.turn).toEqual(a.turn);
    expect(b.session.version).toBe(a.session.version);
    const [runs] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE params ->> 'client_turn_id' = ${key}`;
    expect(runs!.n).toBe(1);
    const [usage] = await h.db.sql<{ count: number }[]>`
      SELECT count FROM ai_usage WHERE user_id = ${ho.userId} AND capability = 'design_assistant'`;
    expect(usage!.count).toBe(1);
  });

  it('answers 429 AI_LIMIT_REACHED at the cap, with the reset time', async () => {
    await setting('ai.limits', { design_assistant: { count: 2, period_days: 7, warn_at: 1 } });
    const id = await project('bedroom_3600');
    await turn(ho.token, id, 'A bedroom').expect(200);
    await turn(ho.token, id, 'A queen bed').expect(200);
    const res = await turn(ho.token, id, 'And a wardrobe').expect(429);
    const err = ErrorEnvelope.parse(res.body).error;
    expect(err.code).toBe('AI_LIMIT_REACHED');
    expect(typeof (err.details as { reset_at?: unknown }).reset_at).toBe('string');
  });

  it('keeps at most 40 turns, oldest dropped', async () => {
    await setting('ai.limits', { design_assistant: { count: 100, period_days: 7, warn_at: 90 } });
    const id = await project('bedroom_3600');
    const first = AssistantTurnResult.parse(
      (await turn(ho.token, id, 'Turn 0 a bedroom').expect(200)).body,
    );
    for (let i = 1; i < 41; i++) await turn(ho.token, id, `Turn ${i}`).expect(200);
    const s = AssistantSession.parse((await session(ho.token, id).expect(200)).body);
    expect(s.turns).toHaveLength(40);
    expect(s.turns.map((t) => t.id)).not.toContain(first.turn.id);
    expect(s.version).toBe(41);
  });
});

describe('clashes and layouts (D-TB-71, D-TB-77, D-TB-79)', () => {
  it('flags a clash before any layout: 409 DESIGN_BRIEF_CONFLICT, then anyway answers 200', async () => {
    const id = await project('small_bedroom');
    const r = AssistantTurnResult.parse(
      (await turn(ho.token, id, 'A master bedroom for two with a king bed.').expect(200)).body,
    );
    expect(r.turn.state_after).toBe('conflict');
    expect(r.session.open_conflicts.map((c) => c.kind)).toEqual(['bed_too_wide']);
    expect(r.turn.reply).toContain('clashes with the room');
    const refused = await layouts(ho.token, id).expect(409);
    const err = ErrorEnvelope.parse(refused.body).error;
    expect(err.code).toBe('DESIGN_BRIEF_CONFLICT');
    expect((err.details as { conflicts: { rule_id: string }[] }).conflicts[0]!.rule_id).toBe(
      'BED-01',
    );
    const ok = AssistantLayoutsResult.parse(
      (await layouts(ho.token, id, { anyway: true }).expect(200)).body,
    );
    expect(ok.anyway).toBe(true);
    expect(ok.conflicts.map((c) => c.kind)).toEqual(['bed_too_wide']);
    expect(ok.weights).toEqual(r.session.brief.weights);
    const s = AssistantSession.parse((await session(ho.token, id).expect(200)).body);
    expect(s.state).toBe('proposed');
  });

  it('answers layouts ranked with the brief when nothing clashes, and 422 with no room', async () => {
    const id = await project('bedroom_3600');
    await turn(
      ho.token,
      id,
      'A master bedroom with a queen bed and a wardrobe and lots of storage.',
    ).expect(200);
    const res = AssistantLayoutsResult.parse((await layouts(ho.token, id).expect(200)).body);
    expect(res.anyway).toBe(false);
    expect(res.conflicts).toEqual([]);
    expect(res.candidates.length).toBeGreaterThan(0);
    expect(res.weights.storage).toBe(3);
    const empty = await request(server())
      .post(`${BASE}/projects`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ title: 'Empty', room_type: 'bedroom' })
      .expect(201);
    expect(code((await layouts(ho.token, empty.body.id).expect(422)).body)).toBe(
      'DESIGN_ROOM_REQUIRED',
    );
    // A turn on a project with no room still runs: the brief grows, the state waits for a room.
    const t = AssistantTurnResult.parse(
      (await turn(ho.token, empty.body.id, 'A bedroom with a desk').expect(200)).body,
    );
    expect(t.turn.state_after).toBe('briefing');
    expect(t.turn.tools).not.toContain('check_conflicts');
  });

  it('AC-05: no turn changes any saved objects[].x_mm or y_mm, and no version is written', async () => {
    const id = await project('bedroom_furnished');
    const before = DesignProjectV2.parse(
      (
        await request(server())
          .get(`${BASE}/projects/${id}`)
          .set(bearer(ho.token))
          .set(V2)
          .expect(200)
      ).body,
    );
    const moved = AssistantTurnResult.parse(
      (
        await turn(
          ho.token,
          id,
          'Move the bed 300 mm to the left and push the wardrobe to the north wall.',
        ).expect(200)
      ).body,
    );
    expect(moved.session.brief.told_lengths[0]?.measurement).toMatchObject({
      value_mm: 300,
      source: 'typed_by_user',
      state: 'estimated',
    });
    const coords = AssistantTurnResult.parse(
      (
        await turn(
          ho.token,
          id,
          plant({
            reply: 'Moved the bed.',
            brief_patch: { x_mm: 600, y_mm: 900 },
            intent: 'continue',
          }),
        ).expect(200)
      ).body,
    );
    expect(coords.turn.blocked).toBe('policy');
    expect(coords.turn.reply).toBe(ASSISTANT_FALLBACK_REPLY);
    await layouts(ho.token, id, { anyway: true }).expect(200);
    const after = DesignProjectV2.parse(
      (
        await request(server())
          .get(`${BASE}/projects/${id}`)
          .set(bearer(ho.token))
          .set(V2)
          .expect(200)
      ).body,
    );
    const at = (p: typeof before) =>
      p.scene!.objects.map((o) => [o.id, o.x_mm, o.y_mm, o.rotation_deg]);
    expect(at(after)).toEqual(at(before));
    expect(after.version).toBe(before.version);
    expect(JSON.stringify(coords.session.brief)).not.toMatch(/"(?:x|y)_mm"/);
    const [run] = await h.db.sql<
      { status: string; error_code: string; params: { model_calls: number } }[]
    >`
      SELECT status, error_code, params FROM ai_runs WHERE id = ${coords.turn.run_id}`;
    expect(run).toMatchObject({ status: 'blocked_policy', error_code: 'POLICY_BLOCKED' });
    expect(run!.params.model_calls).toBe(3);
  });
});

describe('guards, report and start over (D-TB-74, D-TB-75, D-TB-82)', () => {
  it('a reply with an untraced number shows the fixed copy and the run is blocked_policy', async () => {
    const id = await project('bedroom_3600');
    const r = AssistantTurnResult.parse(
      (
        await turn(
          ho.token,
          id,
          plant({ reply: 'The room is 4.7 m wide.', brief_patch: {}, intent: 'continue' }),
        ).expect(200)
      ).body,
    );
    expect(r.turn).toMatchObject({
      blocked: 'untraced_number',
      reply: ASSISTANT_FALLBACK_REPLY,
      ask: null,
    });
    const [run] = await h.db.sql<
      { status: string; error_code: string; output: { blocked: string; detail: string[] } }[]
    >`
      SELECT status, error_code, output FROM ai_runs WHERE id = ${r.turn.run_id}`;
    expect(run).toMatchObject({ status: 'blocked_policy', error_code: 'POLICY_BLOCKED' });
    expect(run!.output.blocked).toBe('untraced_number');
    expect(run!.output.detail).toEqual(['4.7 m']);
    const phrase = AssistantTurnResult.parse(
      (
        await turn(
          ho.token,
          id,
          plant({ reply: 'This is guaranteed.', brief_patch: {}, intent: 'continue' }),
        ).expect(200)
      ).body,
    );
    expect(phrase.turn.blocked).toBe('blocked_phrase');
  });

  it("reports a turn's run through POST /ai/runs/:id/report", async () => {
    const id = await project('bedroom_3600');
    const r = AssistantTurnResult.parse(
      (await turn(ho.token, id, 'A bedroom with a desk').expect(200)).body,
    );
    const run = AiRun.parse(
      (
        await request(server())
          .get(`/api/v1/ai/runs/${r.turn.run_id}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    await request(server())
      .post(`/api/v1/ai/runs/${r.turn.run_id}/report`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ output_id: run.outputs[0]!.id, reason: 'inappropriate', note: 'Odd reply' })
      .expect(201);
    const [rep] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM reports WHERE target_type = 'ai_output' AND target_id = ${run.outputs[0]!.id}`;
    expect(rep!.n).toBe(1);
    // Another member cannot see or report it.
    await request(server())
      .get(`/api/v1/ai/runs/${r.turn.run_id}`)
      .set(bearer(other.token))
      .expect(404);
  });

  it('start over removes the session; runs and usage stay', async () => {
    const id = await project('bedroom_3600');
    await turn(ho.token, id, 'A bedroom with a queen bed').expect(200);
    await request(server())
      .delete(`${BASE}/projects/${id}/assistant`)
      .set(bearer(ho.token))
      .expect(204);
    const s = AssistantSession.parse((await session(ho.token, id).expect(200)).body);
    expect(s).toMatchObject({ state: 'intake', version: 0, turns: [], created_at: null });
    expect(s.brief.wants.bed_size).toBeNull();
    const [runs] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE params ->> 'project_id' = ${id}`;
    expect(runs!.n).toBe(1);
    // "Start over" said in a turn empties the brief too.
    await turn(ho.token, id, 'A bedroom with a queen bed').expect(200);
    const again = AssistantTurnResult.parse(
      (await turn(ho.token, id, 'Start over').expect(200)).body,
    );
    expect(again.turn.state_after).toBe('intake');
    expect(again.session.brief.room_use).toBeNull();
  });

  it('leaves GET /ai/status unchanged: live capabilities only', async () => {
    const status = AiStatus.parse(
      (await request(server()).get('/api/v1/ai/status').set(bearer(ho.token)).expect(200)).body,
    );
    expect(Object.keys(status.capabilities).sort()).toEqual(
      ['design_brief', 'moodboard', 'room_analysis', 'room_redesign'].sort(),
    );
    expect(status.capabilities.design_brief?.remaining).toBeUndefined();
  });
});
