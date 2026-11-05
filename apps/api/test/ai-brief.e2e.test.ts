import { randomUUID } from 'node:crypto';
import {
  FakeAdapter,
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
  validateOutput,
  type JsonSchema,
} from '@tatva/ai';
import {
  AiRun,
  DESIGN_BRIEF_JSON_SCHEMA,
  DesignBrief,
  DesignBriefVersion,
  ErrorEnvelope,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * TB-3 design brief (TB3.2; MB-9 T08, D-TB-24, D-TB-25, D-TB-33). `POST /ai/briefs` creates a run
 * through the gateway from the person's answers; J-30 (the worker suite) is stood in for by
 * `finishAsJ30`, which applies the fake adapter, the copy step, the schema, the generic rules and the
 * brief hook exactly as the worker does. `PATCH` edits the latest version; a sent version is locked.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switches = async (ai: boolean, brief: boolean) => {
  await setting('features.ai', { enabled: ai });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: brief,
    room_redesign: false,
    moodboard: false,
  });
};

const ANSWERS = {
  room_type: 'living',
  style_ids: [] as string[],
  needs: 'More storage and a corner to work from home.',
  must_keep: 'The sofa and the flooring.',
  timeline: 'in_1_to_3_months',
};

const post = (token: string, body: Record<string, unknown>, key = randomUUID()) =>
  request(server())
    .post('/api/v1/ai/briefs')
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const patch = (token: string, runId: string, body: Record<string, unknown>) =>
  request(server()).patch(`/api/v1/ai/briefs/${runId}`).set(bearer(token)).send(body);
const getRun = (token: string, runId: string) =>
  request(server()).get(`/api/v1/ai/runs/${runId}`).set(bearer(token));

/** What J-30 does for a brief on the fake: call, copy, schema, generic rules, hook, write. */
async function finishAsJ30(runId: string, modelOutput?: unknown): Promise<string> {
  const [run] = await h.db.sql<{ params: Record<string, unknown> }[]>`
    SELECT params FROM ai_runs WHERE id = ${runId}`;
  const params = run!.params;
  const schema = DESIGN_BRIEF_JSON_SCHEMA as unknown as JsonSchema;
  const res = await new FakeAdapter().generateText({
    capability: 'design_brief',
    model_id: 'fake-text-1',
    prompt_version: '0.0.0-skeleton',
    system: 'sys',
    user_text:
      modelOutput === undefined
        ? typeof params.user_text === 'string'
          ? params.user_text
          : ''
        : `[[fake:output]]${JSON.stringify(modelOutput)}`,
    images: [],
    schema,
    max_output_tokens: 1200,
  });
  const output = OUTPUT_COPIES.design_brief!(res.output, params);
  const verdict = validateOutput(output, schema);
  const blocked =
    (verdict.ok || verdict.error_code === 'VALIDATION_REMOVED_CONTENT') &&
    OUTPUT_HOOKS.design_brief!(output, params).length > 0;
  const status = blocked ? 'blocked_policy' : verdict.ok ? 'done' : 'failed';
  await h.db.sql`
    UPDATE ai_runs SET status = ${status}::ai_run_status,
           error_code = ${blocked ? 'POLICY_BLOCKED' : verdict.ok ? null : verdict.error_code},
           output = ${verdict.ok && !blocked ? JSON.stringify(verdict.output) : null}::jsonb,
           finished_at = now()
     WHERE id = ${runId}`;
  return status;
}

async function doneBrief(token = ho.token, body: Record<string, unknown> = ANSWERS) {
  const { body: run } = await post(token, body).expect(202);
  expect(await finishAsJ30(run.id)).toBe('done');
  return run.id as string;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const member = memberFactory(h, '9881');
  ho = await member('Priya Malhotra', 'homeowner');
  other = await member('Kabir Rao', 'homeowner');
  pro = await member('Ananya Sethi', 'professional');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await switches(true, true);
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
  await switches(true, true);
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('POST /ai/briefs (MB-9 T08, 22/10:333)', () => {
  it('creates a design_brief run from the answers, with the timeline label, and replays a repeat', async () => {
    const res = await post(ho.token, ANSWERS).expect(202);
    const run = AiRun.parse(res.body);
    expect(run).toMatchObject({ capability: 'design_brief', status: 'queued', output: null });
    expect(res.headers.location).toBe(`/api/v1/ai/runs/${run.id}`);
    const [row] = await h.db.sql<{ params: Record<string, unknown>; input_file_ids: string[] }[]>`
      SELECT params, input_file_ids FROM ai_runs WHERE id = ${run.id}`;
    expect(row!.params).toMatchObject({
      room_type: 'living',
      expected_timeline: 'In 1 to 3 months',
    });
    expect(String(row!.params.user_text)).toContain('What must stay: The sofa and the flooring.');
    expect(row!.input_file_ids).toEqual([]);
    const again = await post(ho.token, ANSWERS).expect(202);
    expect(again.body.id).toBe(run.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('reads back a DesignBrief with the timeline copied, never generated (D-TB-24)', async () => {
    const id = await doneBrief(ho.token, { ...ANSWERS, needs: 'Better light.' });
    const run = AiRun.parse((await getRun(ho.token, id).expect(200)).body);
    const brief = DesignBrief.parse(run.output);
    expect(brief.sections.timeline).toBe('In 1 to 3 months');
    const skipped = await doneBrief(ho.token, {
      ...ANSWERS,
      needs: 'Easy to clean.',
      timeline: undefined,
    });
    const out = DesignBrief.parse(
      AiRun.parse((await getRun(ho.token, skipped).expect(200)).body).output,
    );
    expect(out.sections.timeline).toBe('Not stated');
  });

  it('a budget or money figure in a generated section ends blocked_policy', async () => {
    const { body } = await post(ho.token, { ...ANSWERS, needs: 'Storage.' }).expect(202);
    const fake = (
      await new FakeAdapter().generateText({
        capability: 'design_brief',
        model_id: 'm',
        prompt_version: 'p',
        system: 's',
        user_text: '',
        images: [],
        schema: DESIGN_BRIEF_JSON_SCHEMA,
        max_output_tokens: 10,
      })
    ).output as { sections: Record<string, unknown> };
    const leaked = {
      ...fake,
      sections: { ...fake.sections, summary: 'Keep it within a budget of 5 lakh.' },
    };
    expect(await finishAsJ30(body.id, leaked)).toBe('blocked_policy');
  });

  it('refuses a budget_band, long answers, a professional, and switched-off states', async () => {
    expect(
      code((await post(ho.token, { ...ANSWERS, budget_band: 'b2' }).expect(400)).body).code,
    ).toBe('VALIDATION_FAILED');
    await post(ho.token, { ...ANSWERS, needs: 'x'.repeat(601) }).expect(400);
    expect(code((await post(pro.token, ANSWERS).expect(403)).body).code).toBe('ROLE_REQUIRED');
    await switches(true, false);
    expect(code((await post(ho.token, ANSWERS).expect(503)).body).code).toBe('AI_DISABLED');
    await switches(false, true);
    expect(code((await post(ho.token, ANSWERS).expect(503)).body).code).toBe('AI_DISABLED');
    await switches(true, true);
    await setting('ai.kill_switch', true);
    expect(code((await post(ho.token, ANSWERS).expect(503)).body).code).toBe('AI_DISABLED');
  });

  it('one active run per person: a second brief while one is queued is 409', async () => {
    await post(ho.token, { ...ANSWERS, needs: 'Space for guests.' }).expect(202);
    expect(
      code((await post(ho.token, { ...ANSWERS, needs: 'Safe for children.' }).expect(409)).body)
        .code,
    ).toBe('AI_RUN_IN_PROGRESS');
  });

  it("refuses another person's board and room reading as context", async () => {
    const [board] = await h.db.sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${other.userId}, 'Not mine') RETURNING id`;
    expect(
      code((await post(ho.token, { ...ANSWERS, board_id: board!.id }).expect(404)).body).code,
    ).toBe('NOT_FOUND');
    const [mine] = await h.db.sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${ho.userId}, 'Mine') RETURNING id`;
    await post(ho.token, {
      ...ANSWERS,
      needs: 'Better light from the board.',
      board_id: mine!.id,
    }).expect(202);
    await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE status = 'queued'`;
    expect(
      code((await post(ho.token, { ...ANSWERS, analysis_run_id: randomUUID() }).expect(404)).body)
        .code,
    ).toBe('AI_RUN_NOT_FOUND');
  });
});

describe('PATCH /ai/briefs/{runId} (D-TB-25, 22/10:334)', () => {
  it('edits the latest version in place until it is sent', async () => {
    const id = await doneBrief(ho.token, { ...ANSWERS, needs: 'An edit test.' });
    const first = AiRun.parse(
      (await patch(ho.token, id, { sections: { summary: 'A calmer room.' } }).expect(200)).body,
    );
    const versions = (first.output as { versions: unknown[] }).versions.map((v) =>
      DesignBriefVersion.parse(v),
    );
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, after_send: false, sent_at: null });
    expect(versions[0]!.sections.summary).toBe('A calmer room.');
    expect(versions[0]!.sections.timeline).toBe('In 1 to 3 months');
    const second = AiRun.parse(
      (await patch(ho.token, id, { sections: { needs: 'Storage too.' } }).expect(200)).body,
    );
    const v = (second.output as { versions: DesignBriefVersion[] }).versions;
    expect(v).toHaveLength(1);
    expect(v[0]!.sections).toMatchObject({ summary: 'A calmer room.', needs: 'Storage too.' });
  });

  it('locks a sent version (409) and makes a new version after send on request', async () => {
    const id = await doneBrief(ho.token, { ...ANSWERS, needs: 'A lock test.' });
    await patch(ho.token, id, { sections: { summary: 'Sent version.' } }).expect(200);
    // The send itself is TB3.4; here the version is marked sent directly.
    await h.db.sql`
      UPDATE ai_runs SET output = jsonb_set(output, '{versions,0,sent_at}', to_jsonb(${new Date().toISOString()}::text))
       WHERE id = ${id}`;
    expect(
      code((await patch(ho.token, id, { sections: { summary: 'Changed.' } }).expect(409)).body)
        .code,
    ).toBe('AI_BRIEF_LOCKED');
    const after = AiRun.parse(
      (
        await patch(ho.token, id, {
          new_version: true,
          sections: { summary: 'After send.' },
        }).expect(200)
      ).body,
    );
    const v = (after.output as { versions: DesignBriefVersion[] }).versions;
    expect(v.map((x) => [x.version, x.after_send])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(v[0]!.sections.summary).toBe('Sent version.');
    expect(v[1]!.sections.summary).toBe('After send.');
  });

  it('refuses a phone number, an email and a measurement in an edit, and the timeline', async () => {
    const id = await doneBrief(ho.token, { ...ANSWERS, needs: 'A refusal test.' });
    for (const summary of [
      'Call me on 98765 43210',
      'Mail me at asha.k@example.com',
      'A 6 ft desk',
    ]) {
      expect(
        code((await patch(ho.token, id, { sections: { summary } }).expect(400)).body).code,
      ).toBe('VALIDATION_FAILED');
    }
    await patch(ho.token, id, { sections: { timeline: 'Soon' } }).expect(400);
  });

  it("is 404 for another person's brief and for a room reading", async () => {
    const id = await doneBrief(ho.token, { ...ANSWERS, needs: 'Owner test.' });
    expect(
      code((await patch(other.token, id, { sections: { summary: 'Mine now.' } }).expect(404)).body)
        .code,
    ).toBe('AI_RUN_NOT_FOUND');
    await patch(ho.token, randomUUID(), { sections: { summary: 'x' } }).expect(404);
  });

  it('a deleted brief is gone for its owner', async () => {
    const id = await doneBrief(ho.token, { ...ANSWERS, needs: 'Delete test.' });
    await request(server()).delete(`/api/v1/ai/runs/${id}`).set(bearer(ho.token)).expect(204);
    await getRun(ho.token, id).expect(404);
    await patch(ho.token, id, { sections: { summary: 'x' } }).expect(404);
  });
});
