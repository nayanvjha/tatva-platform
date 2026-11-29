import { createHash } from 'node:crypto';
import {
  AdminEvalNextPair,
  AdminEvalRunList,
  AdminEvalSummaryResponse,
  type RoomEvalCaseResult,
} from '@tatva/contracts';
import postgres from 'postgres';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { writeRoomEvalRun } from '../scripts/room-eval';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * ARD 12 (prompt 12 I.6): the staff blind A/B review routes. Role matrix (members and Support are
 * refused), provider names absent from list and pair responses, audited ratings, one rating per
 * rater per pair, reveal only after finishing (or to a super admin), and eval spend counted in the
 * monthly envelope. Signing a link is local (no object store call), so no SeaweedFS write is needed.
 */

let h: Harness;
let ops: string;
let ops2: string;
let sup: string;
let support: string;
let memberToken: string;
let runA: string;
let runB: string;
const server = () => h.app.getHttpServer();

/** The harness's opaque slot: a key never names the provider. */
const slot = (provider: string, id: string) =>
  createHash('sha256').update(`g1:${provider}:${id}`).digest('hex').slice(0, 24);

const caseResult = (id: string, provider: string): RoomEvalCaseResult => ({
  case_id: id,
  kind: 'redesign',
  preservation: 'strict',
  brief: `Warm living room ${id}`,
  status: 'done',
  error_code: null,
  metrics: null,
  judge: null,
  judge_status: 'skipped',
  failures: [],
  latency_ms: 1000,
  cost_paise: 400,
  retries: 0,
  output_refs: [`eval/room-image/v1/g1/${slot(provider, id)}/output-0.png`],
  input_ref: `eval/room-image/v1/g1/${slot(provider, id)}/input.jpg`,
  prompt_version: 'c4',
  compiler_version: 'c4',
  instruction_hash: 'a'.repeat(64),
  seed: 12,
});

async function evalRow(provider: string, model: string, cases: string[]): Promise<string> {
  const results = cases.map((c) => caseResult(c, provider));
  const [r] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_eval_runs (capability, set_version, provider, model_id, prompt_version, results, summary, run_by)
    VALUES ('room_redesign', 'room-image/v1', ${provider}, ${model}, 'c4', ${JSON.stringify(results)}::jsonb,
            ${JSON.stringify({ group: 'g1', real: true, cost_paise: 1200 })}::jsonb, 'test')
    RETURNING id`;
  return r!.id;
}

const get = (cookie: string, path: string) =>
  request(server()).get(`/api/v1/admin/ai/eval-runs${path}`).set('Cookie', cookie);
const post = (cookie: string, path: string, body: object) =>
  request(server())
    .post(`/api/v1/admin/ai/eval-runs${path}`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN)
    .send(body);

async function rateAll(cookie: string, run: string): Promise<number> {
  let n = 0;
  for (;;) {
    const next = AdminEvalNextPair.parse(
      (await get(cookie, `/${run}/pairs/next`).expect(200)).body,
    );
    if (next.state !== 'pair') return n;
    const text = JSON.stringify(next);
    for (const word of ['gemini', 'openai-image', 'gpt-image', 'nano-banana'])
      expect(text).not.toContain(word);
    await post(cookie, `/${run}/ratings`, {
      pair_key: next.pair.pair_key,
      left_ref: next.pair.left.ref,
      right_ref: next.pair.right.ref,
      choice: n % 2 === 0 ? 'left' : 'tie',
      scores: { realism: 4 },
      failures: [],
    }).expect(201);
    n++;
  }
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  ops = await staffSession(h, 'ops-eval@tatva.test', 'ops');
  ops2 = await staffSession(h, 'ops-eval-2@tatva.test', 'ops');
  sup = await staffSession(h, 'founder-eval@tatva.test', 'super_admin');
  support = await staffSession(h, 'support-eval@tatva.test', 'support');
  memberToken = (await memberFactory(h, '9871')('Asha Verma', 'homeowner')).token;
  runA = await evalRow('gemini', 'gemini-nano-banana-2.1', ['c-1', 'c-2', 'c-3']);
  runB = await evalRow('openai-image', 'gpt-image-2', ['c-1', 'c-2', 'c-3']);
});

afterAll(async () => {
  await h?.close();
});

describe('admin eval review', () => {
  it('members and Support are refused; Ops lists runs without provider names', async () => {
    await request(server())
      .get('/api/v1/admin/ai/eval-runs')
      .set(bearer(memberToken))
      // W0.07 (AC-07): was [401, 403, 404]; a member token is not a staff session, so the staff
      // realm answers 401 exactly.
      .expect(401);
    await get(support, '').expect(403);
    const res = await get(ops, '').expect(200);
    const list = AdminEvalRunList.parse(res.body);
    expect(list.data.map((r) => r.id).sort()).toEqual([runA, runB].sort());
    expect(list.data[0]).toMatchObject({
      case_count: 3,
      pair_count: 3,
      rated_by_me: 0,
      real: true,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/gemini|openai/);
    await get(ops, '/not-a-uuid/pairs/next').expect(404);
  });

  it('pairs are blind, signed for 5 minutes, and progress through the run', async () => {
    const next = AdminEvalNextPair.parse((await get(ops, `/${runA}/pairs/next`).expect(200)).body);
    expect(next.state).toBe('pair');
    if (next.state !== 'pair') return;
    expect(next.pair).toMatchObject({ position: 1, total: 3, case_id: 'c-1', expires_in_s: 300 });
    expect(next.pair.left.ref).not.toBe(next.pair.right.ref);
    expect(next.pair.input_url).toContain('X-Amz-Expires=300');
    expect(next.pair.left.url).not.toContain('gemini');
    expect(next.pair.brief).toBe('Warm living room c-1');
  });

  it('a rating is audited and unique per rater and pair; wrong refs are refused', async () => {
    const next = AdminEvalNextPair.parse((await get(ops, `/${runA}/pairs/next`).expect(200)).body);
    if (next.state !== 'pair') throw new Error('no pair');
    const body = {
      pair_key: next.pair.pair_key,
      left_ref: next.pair.left.ref,
      right_ref: next.pair.right.ref,
      choice: 'right',
      scores: { realism: 3, still_my_room: 4 },
      failures: ['floating_object'],
    };
    await post(ops, `/${runA}/ratings`, { ...body, left_ref: 'nope' }).expect(404);
    await post(ops, `/${runA}/ratings`, body).expect(201);
    await post(ops, `/${runA}/ratings`, body).expect(409);
    const [a] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai.eval_rating' AND entity_id = ${runA}::uuid`;
    expect(a!.n).toBe(1);
    const after = AdminEvalNextPair.parse((await get(ops, `/${runA}/pairs/next`).expect(200)).body);
    expect(after.state === 'pair' && after.pair.position).toBe(2);
  });

  it('providers stay hidden until the rater finishes; a super admin sees them early', async () => {
    const hidden = AdminEvalSummaryResponse.parse(
      (await get(ops, `/${runA}/summary`).expect(200)).body,
    );
    expect(hidden).toEqual({ state: 'hidden', rated: 1, total: 3 });
    const early = AdminEvalSummaryResponse.parse(
      (await get(sup, `/${runA}/summary`).expect(200)).body,
    );
    expect(early.state).toBe('revealed');
    expect(await rateAll(ops, runA)).toBe(2);
    expect(await rateAll(ops2, runA)).toBe(3);
    const done = AdminEvalNextPair.parse((await get(ops, `/${runA}/pairs/next`).expect(200)).body);
    expect(done).toEqual({ state: 'done', rated: 3 });
    const shown = AdminEvalSummaryResponse.parse(
      (await get(ops, `/${runA}/summary`).expect(200)).body,
    );
    if (shown.state !== 'revealed') throw new Error('hidden');
    expect(shown.raters).toBe(2);
    expect(shown.ratings).toBe(6);
    expect(shown.candidates.map((c) => c.provider).sort()).toEqual(['gemini', 'openai-image']);
    const total = shown.candidates.reduce((s, c) => s + c.wins + c.losses + c.ties + c.both_bad, 0);
    expect(total).toBe(12);
  });

  it('LIVE-02 F-3: the writer stores objects with a raw client and with the app client', async () => {
    const row = {
      capability: 'room_redesign' as const,
      provider: 'gemini',
      model_id: 'gemini-nano-banana-2.1',
      prompt_version: 'c5',
      results: [caseResult('w-1', 'gemini')],
      summary: { group: 'g-write', real: true, cost_paise: 0 } as never,
      run_by: 'test',
    };
    const raw = postgres(h.db.url, { max: 1, onnotice: () => undefined });
    try {
      const ids = [
        await writeRoomEvalRun(raw as never, row),
        await writeRoomEvalRun(h.db.sql as never, row),
      ];
      const types = await h.db.sql<{ s: string; r: string }[]>`
        SELECT jsonb_typeof(summary) AS s, jsonb_typeof(results) AS r FROM ai_eval_runs
         WHERE id = ANY (${ids}::uuid[])`;
      expect(types).toEqual([
        { s: 'object', r: 'array' },
        { s: 'object', r: 'array' },
      ]);
    } finally {
      await raw.end();
    }
  });

  it('LIVE-02 F-3: a double-encoded duplicate is parsed but not counted twice or listed', async () => {
    const gateway = h.app.get(AiGatewayService);
    const before = await gateway.monthSpend();
    const results = [caseResult('c-1', 'gemini')];
    // As staging row 4172ad2a: the same round as runA, stored as a JSON string.
    const [dup] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_eval_runs (capability, set_version, provider, model_id, prompt_version, results, summary, run_by)
      VALUES ('room_redesign', 'room-image/v1', 'gemini', 'gemini-nano-banana-2.1', 'c4',
              to_jsonb(${JSON.stringify(results)}::text),
              to_jsonb(${JSON.stringify({ group: 'g1', real: true, cost_paise: 1200 })}::text), 'test')
      RETURNING id`;
    const [t] = await h.db.sql<{ s: string }[]>`
      SELECT jsonb_typeof(summary) AS s FROM ai_eval_runs WHERE id = ${dup!.id}::uuid`;
    expect(t!.s).toBe('string');
    expect(await gateway.monthSpend()).toBe(before);
    const list = AdminEvalRunList.parse((await get(ops, '').expect(200)).body);
    expect(list.data.map((r) => r.id)).not.toContain(dup!.id);
    // A lone string row (no object twin) is parsed and counted.
    await h.db.sql`
      INSERT INTO ai_eval_runs (capability, set_version, provider, model_id, prompt_version, results, summary, run_by)
      VALUES ('room_redesign', 'room-image/v1', 'gemini', 'gemini-nano-banana-2.1', 'c4',
              to_jsonb(${JSON.stringify(results)}::text),
              to_jsonb(${JSON.stringify({ group: 'g-lone', real: true, cost_paise: 300 })}::text), 'test')`;
    expect((await gateway.monthSpend()) - before).toBe(300);
    await h.db
      .sql`DELETE FROM ai_eval_runs WHERE summary #>> '{}' LIKE '%g-lone%' OR id = ${dup!.id}::uuid`;
  });

  it('eval spend counts against the monthly AI envelope', async () => {
    const gateway = h.app.get(AiGatewayService);
    const before = await gateway.monthSpend();
    await evalRow('gemini', 'gemini-nano-banana-2.1', ['c-9']);
    expect((await gateway.monthSpend()) - before).toBe(1200);
  });
});
