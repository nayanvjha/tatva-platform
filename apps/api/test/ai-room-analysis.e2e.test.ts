import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FakeAdapter,
  INTAKE_FIXTURES,
  OUTPUT_HOOKS,
  validateOutput,
  type JsonSchema,
} from '@tatva/ai';
import {
  AiRun,
  ErrorEnvelope,
  ROOM_ANALYSIS_JSON_SCHEMA,
  RoomAnalysis,
  RoomAnalysisEdits,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { sha, uploads } from './uploads';

/**
 * TB-2 room analysis (TB2.3; MB-9 T06, D-TB-14, D-TB-16, D-TB-20). `POST /ai/room-analysis` creates a
 * run through the gateway for a photo that passed the intake check; J-30 (covered in the worker suite,
 * `apps/worker/test/mb8-ai.test.ts`) is stood in for here by `finishAsJ30`, which applies the fake
 * adapter, the schema, the generic rules and the hook exactly as the worker does and writes the
 * result. `PATCH` stores the person's corrections in `output.user_edits`.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
let up: ReturnType<typeof uploads>;

const server = () => h.app.getHttpServer();
const FIXTURES = join(__dirname, 'ai/fixtures');
const fixture = (name: string) => INTAKE_FIXTURES.find((f) => f.name === name)!;
const bytesOf = (name: string) => readFileSync(join(FIXTURES, fixture(name).file));
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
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

const post = (token: string, body: Record<string, unknown>) =>
  request(server())
    .post('/api/v1/ai/room-analysis')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send(body);
const patch = (token: string, runId: string, body: Record<string, unknown>) =>
  request(server()).patch(`/api/v1/ai/room-analysis/${runId}`).set(bearer(token)).send(body);
const getRun = (token: string, runId: string) =>
  request(server()).get(`/api/v1/ai/runs/${runId}`).set(bearer(token));

/** Uploaded, completed and scanned clean, as J-12 leaves an `ai_input` photo. */
async function photo(token: string, name: string): Promise<string> {
  const bytes = bytesOf(name);
  const created = await request(server())
    .post('/api/v1/files')
    .set(bearer(token))
    .send({ purpose: 'ai_input', mime: 'image/png', size_bytes: bytes.length, sha256: sha(bytes) })
    .expect(201);
  const sent = await up.upload(created.body.upload as Parameters<typeof up.upload>[0], bytes, {
    'Content-Type': 'image/png',
  });
  expect(sent.status).toBe(204);
  await request(server())
    .post(`/api/v1/files/${created.body.file_id}/complete`)
    .set(bearer(token))
    .expect(202);
  await up.processed(created.body.file_id, 'pending');
  await h.db.sql`UPDATE files SET width = 16, height = 16 WHERE id = ${created.body.file_id}`;
  return created.body.file_id as string;
}

/** A photo that passed `POST /ai/room-photos`. */
async function checked(token: string, name: string): Promise<string> {
  const fileId = await photo(token, name);
  await request(server())
    .post('/api/v1/ai/room-photos')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ file_id: fileId })
    .expect(200);
  return fileId;
}

/** What J-30 does for room analysis on the fake: call, schema, generic rules, hook, write. */
async function finishAsJ30(runId: string, modelOutput?: unknown): Promise<string> {
  const [run] = await h.db.sql<{ file_id: string }[]>`
    SELECT input_file_ids[1] AS file_id FROM ai_runs WHERE id = ${runId}`;
  const [file] = await h.db.sql<
    { sha256: string }[]
  >`SELECT sha256 FROM files WHERE id = ${run!.file_id}`;
  const schema = ROOM_ANALYSIS_JSON_SCHEMA as unknown as JsonSchema;
  const res = await new FakeAdapter().analyseImage({
    capability: 'room_analysis',
    model_id: 'fake-vision-1',
    prompt_version: '0.0.0-skeleton',
    system: 'sys',
    user_text: modelOutput === undefined ? '' : `[[fake:output]]${JSON.stringify(modelOutput)}`,
    images: [
      {
        file_id: run!.file_id,
        url: 'fake://x',
        mime: 'image/png',
        width: 16,
        height: 16,
        sha256: file!.sha256,
      },
    ],
    schema: schema,
    max_output_tokens: 1200,
  });
  const verdict = validateOutput(res.output, schema);
  const blocked =
    (verdict.ok || verdict.error_code === 'VALIDATION_REMOVED_CONTENT') &&
    OUTPUT_HOOKS.room_analysis!(res.output).length > 0;
  const status = blocked ? 'blocked_policy' : verdict.ok ? 'done' : 'failed';
  await h.db.sql`
    UPDATE ai_runs SET status = ${status}::ai_run_status,
           error_code = ${blocked ? 'POLICY_BLOCKED' : verdict.ok ? null : verdict.error_code},
           output = ${verdict.ok && !blocked ? JSON.stringify(res.output) : null}::jsonb,
           finished_at = now()
     WHERE id = ${runId}`;
  return status;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  up = uploads(h);
  const member = memberFactory(h, '9879');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  pro = await member('Sana Khan', 'professional');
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
  // One active run per person: close anything a previous test left queued.
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('POST /ai/room-analysis (MB-9 T06)', () => {
  it('creates a room_analysis run for a checked photo, with the active prompt only, and replays a repeat', async () => {
    const fileId = await checked(ho.token, 'ok');
    const res = await post(ho.token, { file_id: fileId }).expect(202);
    const run = AiRun.parse(res.body);
    expect(run).toMatchObject({ capability: 'room_analysis', status: 'queued', output: null });
    expect(res.headers.location).toBe(`/api/v1/ai/runs/${run.id}`);
    // Seed 020's `p1` is inactive, so the run records the skeleton (D-TB-15).
    expect(run.provenance).toMatchObject({ provider: 'fake', prompt_version: '0.0.0-skeleton' });
    const again = await post(ho.token, { file_id: fileId }).expect(202);
    expect(again.body.id).toBe(run.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('reads back a RoomAnalysis output with the AI tag fields once J-30 has run', async () => {
    const fileId = await checked(ho.token, 'ok');
    const { body } = await post(ho.token, { file_id: fileId }).expect(202);
    expect(await finishAsJ30(body.id)).toBe('done');
    const run = AiRun.parse((await getRun(ho.token, body.id).expect(200)).body);
    expect(run.status).toBe('done');
    expect(RoomAnalysis.parse(run.output)).toMatchObject({ room_type: 'living', refusal: null });
    expect(run.provenance).toEqual({
      provider: 'fake',
      model_id: 'fake-vision-1',
      region: 'local',
      prompt_version: '0.0.0-skeleton',
      data_left_india: false,
    });
  });

  it('a measurement in the reading ends blocked_policy and keeps no output', async () => {
    const fileId = await checked(ho.token, 'ok');
    const { body } = await post(ho.token, { file_id: fileId }).expect(202);
    // EC-008: the fake adds `details` (the worker splits them off); this run checks the old fields.
    const out = await new FakeAdapter().analyseImage({
      capability: 'room_analysis',
      model_id: 'm',
      prompt_version: 'v',
      system: '',
      user_text: '',
      images: [],
      schema: {},
      max_output_tokens: 1,
    });
    const { details: _details, ...raw } = out.output as Record<string, unknown>;
    const base = RoomAnalysis.parse(raw);
    expect(await finishAsJ30(body.id, { ...base, notes: ['The wall is 3 m wide'] })).toBe(
      'blocked_policy',
    );
    const run = AiRun.parse((await getRun(ho.token, body.id).expect(200)).body);
    expect(run).toMatchObject({
      status: 'blocked_policy',
      error_code: 'POLICY_BLOCKED',
      output: null,
    });
  });

  it('AIA-1: reads an own clean, EXIF-stripped photo whose moderation is pending, with no check', async () => {
    const unchecked = await photo(ho.token, 'ok');
    const [f] = await h.db.sql<{ moderation_status: string }[]>`
      SELECT moderation_status::text AS moderation_status FROM files WHERE id = ${unchecked}`;
    expect(f!.moderation_status).toBe('pending');
    const res = await post(ho.token, { file_id: unchecked }).expect(202);
    expect(AiRun.parse(res.body).capability).toBe('room_analysis');
  });

  it('AIA-1: still refuses an unscanned, blocked, unstripped, flagged or removed photo', async () => {
    const cases: [string, string][] = [
      ["scan_status = 'pending'", 'not_scanned'],
      ["scan_status = 'blocked'", 'blocked'],
      ['exif_stripped = false', 'not_stripped'],
      ["moderation_status = 'flagged'", 'moderation'],
      ["moderation_status = 'removed'", 'moderation'],
    ];
    for (const [change, reason] of cases) {
      const fileId = await photo(ho.token, 'ok');
      await h.db.sql.unsafe(`UPDATE files SET ${change} WHERE id = $1`, [fileId]);
      const res = await post(ho.token, { file_id: fileId }).expect(422);
      expect(code(res.body)).toMatchObject({ code: 'FILE_NOT_READY', details: { reason } });
    }
    // An approved photo reads as before.
    const approved = await photo(ho.token, 'ok');
    await h.db.sql`UPDATE files SET moderation_status = 'approved' WHERE id = ${approved}`;
    await post(ho.token, { file_id: approved }).expect(202);
  });

  it('AIA-1: a photo whose newest intake check refused it stays refused', async () => {
    const fileId = await photo(ho.token, 'ok');
    await h.db.sql`
      INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                           input_file_ids, params, output, consent_version, data_left_india, finished_at)
      VALUES (${ho.userId}, 'room_analysis', 'unclear_photo', 'fake', 'fake-vision-1', 'local', 'p1',
              ${sha(Buffer.from(`refused:${fileId}`))}, ${`{${fileId}}`}::uuid[], '{"stage":"intake"}'::jsonb,
              '{"refusal":"not_a_room","warnings":[]}'::jsonb, 'ai-processing-0', false, now())`;
    const res = await post(ho.token, { file_id: fileId }).expect(422);
    expect(code(res.body)).toMatchObject({
      code: 'FILE_NOT_READY',
      details: { reason: 'photo_refused' },
    });
  });

  it('accept_warnings after a warning', async () => {
    const dark = await checked(ho.token, 'too-dark');
    expect(code((await post(ho.token, { file_id: dark }).expect(422)).body)).toMatchObject({
      code: 'AI_PHOTO_UNCLEAR',
      details: { reason: 'warnings_not_accepted' },
    });
    const res = await post(ho.token, { file_id: dark, accept_warnings: true }).expect(202);
    const [row] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${res.body.id}`;
    expect(row!.params).toMatchObject({ accepted_warnings: ['too_dark'] });
  });

  it('answers 404 for another person’s photo and 403 for a professional', async () => {
    const fileId = await checked(ho.token, 'ok');
    expect(code((await post(other.token, { file_id: fileId }).expect(404)).body).code).toBe(
      'NOT_FOUND',
    );
    expect((await post(pro.token, { file_id: fileId })).status).toBe(403);
  });

  it('honours the flag, the capability switch, the paused list and the kill switch', async () => {
    const fileId = await checked(ho.token, 'ok');
    const reason = async () => code((await post(ho.token, { file_id: fileId }).expect(503)).body);
    await switches(false, true);
    expect((await reason()).code).toBe('AI_DISABLED');
    await switches(true, false);
    expect(await reason()).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'capability_off' },
    });
    await switches(true, true);
    await setting('ai.paused_capabilities', ['room_analysis']);
    expect(await reason()).toMatchObject({ details: { reason: 'capability_paused' } });
    await setting('ai.paused_capabilities', []);
    await setting('ai.kill_switch', true);
    expect(await reason()).toMatchObject({ details: { reason: 'paused' } });
  });
});

describe('PATCH /ai/room-analysis/{runId}', () => {
  async function doneRun(): Promise<string> {
    const fileId = await checked(ho.token, 'ok');
    const { body } = await post(ho.token, { file_id: fileId }).expect(202);
    await finishAsJ30(body.id);
    return body.id as string;
  }

  it('stores the corrections as user_edits, merged and stamped, and keeps the reading', async () => {
    const runId = await doneRun();
    await patch(ho.token, runId, { room_type: 'study' }).expect(200);
    const res = await patch(ho.token, runId, { furniture: ['sofa', 'bookshelf'] }).expect(200);
    const run = AiRun.parse(res.body);
    const edits = RoomAnalysisEdits.parse(run.output!.user_edits);
    expect(edits).toMatchObject({ room_type: 'study', furniture: ['sofa', 'bookshelf'] });
    expect(Date.parse(edits.edited_at)).toBeGreaterThan(Date.now() - 60_000);
    expect(run.output!.room_type).toBe('living');
  });

  it('refuses a number with a unit, an unknown furniture word and an unknown style', async () => {
    const runId = await doneRun();
    const measured = await patch(ho.token, runId, { furniture: ['10-ft-table'] }).expect(400);
    expect(code(measured.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: '$.furniture[0]', rule: 'measurement' }] },
    });
    const unknown = await patch(ho.token, runId, { furniture: ['spaceship'] }).expect(400);
    expect(code(unknown.body).details).toMatchObject({ issues: [{ rule: 'unknown_tag' }] });
    const style = await patch(ho.token, runId, { style_ids: [randomUUID()] }).expect(400);
    expect(code(style.body).details).toMatchObject({ issues: [{ rule: 'unknown_style' }] });
    await patch(ho.token, runId, { palette: ['#ffffff'] }).expect(400);
  });

  it('answers 409 before the reading is done, 404 to another person and 403 to a professional', async () => {
    // A photo no earlier test read: the same bytes within 10 minutes replay the finished run.
    const fileId = await checked(ho.token, 'too-close');
    const { body } = await post(ho.token, { file_id: fileId, accept_warnings: true }).expect(202);
    expect(
      code((await patch(ho.token, body.id, { room_type: 'study' }).expect(409)).body).code,
    ).toBe('INVALID_STATE');
    await finishAsJ30(body.id);
    expect(
      code((await patch(other.token, body.id, { room_type: 'study' }).expect(404)).body).code,
    ).toBe('AI_RUN_NOT_FOUND');
    expect((await patch(pro.token, body.id, { room_type: 'study' })).status).toBe(403);
    await switches(false, true);
    expect(
      code((await patch(ho.token, body.id, { room_type: 'study' }).expect(503)).body).code,
    ).toBe('AI_DISABLED');
  });

  it('deleting the run removes the reading and the corrections, and retires the photo check', async () => {
    const runId = await doneRun();
    await patch(ho.token, runId, { room_type: 'study' }).expect(200);
    await request(server())
      .delete(`/api/v1/ai/runs/${runId}`)
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .expect(204);
    await getRun(ho.token, runId).expect(404);
    await patch(ho.token, runId, { room_type: 'study' }).expect(404);
    const [row] = await h.db.sql<{ output: unknown; file_id: string }[]>`
      SELECT output, input_file_ids[1] AS file_id FROM ai_runs WHERE id = ${runId}`;
    expect(row!.output).toBeNull();
    const live = await h.db.sql`
      SELECT 1 FROM ai_runs WHERE user_id = ${ho.userId} AND deleted_at IS NULL
         AND ${row!.file_id}::uuid = ANY (input_file_ids)`;
    expect(live.length).toBe(0);
  });
});
