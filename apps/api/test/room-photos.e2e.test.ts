import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_ROOM_DETAILS, INTAKE_FIXTURES } from '@tatva/ai';
import {
  AiRun,
  ErrorEnvelope,
  ROOM_ANALYSIS_V2_JSON_SCHEMA,
  RoomPhotoSet,
  RoomReadingFindings,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { sha, uploads } from './uploads';

/**
 * EC-008 room photo sets and findings (home design ecosystem Prompt 008). Saving a room needs no AI
 * (D-EC-0801); the reading of all photos goes through the gateway (D-EC-0807); findings live in
 * `room_findings` beside the unchanged output (D-EC-0803) and carry "no measurement" provenance
 * (D-EC-0805). J-30's split is stood in for by writing the run and the findings row as the worker does
 * (the split itself is covered in `apps/worker/test/room-findings.test.ts`).
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
let up: ReturnType<typeof uploads>;

const server = () => h.app.getHttpServer();
const FIXTURES = join(__dirname, 'ai/fixtures');
const bytesOf = (name: string) =>
  readFileSync(join(FIXTURES, INTAKE_FIXTURES.find((f) => f.name === name)!.file));
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switches = async (roomAnalysis: boolean) => {
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', {
    room_analysis: roomAnalysis,
    design_brief: false,
    room_redesign: false,
    moodboard: false,
  });
};
const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

/** Uploaded, completed and scanned clean, as J-12 leaves an `ai_input` photo. */
async function photo(token: string, name: string, longEdge = 2000): Promise<string> {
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
  await h.db
    .sql`UPDATE files SET width = ${longEdge}, height = ${Math.round(longEdge * 0.75)} WHERE id = ${created.body.file_id}`;
  return created.body.file_id as string;
}

const check = (token: string, fileId: string) =>
  api('post', '/ai/room-photos', token).send({ file_id: fileId });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 3 });
  up = uploads(h);
  const member = memberFactory(h, '9880');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  pro = await member('Ishaan Mehta', 'professional');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await switches(true);
  for (const p of [ho, other]) {
    await api('post', '/me/consents', p.token)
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
  await switches(true);
  await setting('rooms.photo_sets', { max_photos: 5, min_long_edge_px: 1024 });
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('room photo sets (EC-008)', () => {
  it('saves up to 5 photos with a main view and a low-resolution warning, without any AI call', async () => {
    const a = await photo(ho.token, 'ok');
    const b = await photo(ho.token, 'ok', 800);
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId}`;
    const res = await api('post', '/rooms/photo-sets', ho.token)
      .send({ file_ids: [a, b], main_file_id: b })
      .expect(201);
    const set = RoomPhotoSet.parse(res.body);
    expect(set.photos.map((p) => [p.file_id, p.position, p.is_main, p.warnings])).toEqual([
      [a, 0, false, []],
      [b, 1, true, ['low_resolution']],
    ]);
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId}`;
    expect(after[0]!.n).toBe(before[0]!.n);
    const list = await api('get', '/rooms/photo-sets', ho.token).expect(200);
    expect((list.body as { items: { id: string }[] }).items[0]!.id).toBe(set.id);
  });

  it('keeps the photos when room reading is not set up: the set saves, the reading answers AI_DISABLED', async () => {
    const a = await photo(ho.token, 'ok');
    const set = RoomPhotoSet.parse(
      (
        await api('post', '/rooms/photo-sets', ho.token)
          .send({ file_ids: [a] })
          .expect(201)
      ).body,
    );
    await switches(false);
    const res = await api('post', `/rooms/photo-sets/${set.id}/reading`, ho.token).send({});
    expect(res.status).toBe(503);
    expect(code(res.body).code).toBe('AI_DISABLED');
    await api('get', `/rooms/photo-sets/${set.id}`, ho.token).expect(200);
  });

  it('refuses a sixth photo, a repeat across rooms, and another member’s photo or room', async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => photo(ho.token, 'ok')));
    const set = RoomPhotoSet.parse(
      (await api('post', '/rooms/photo-sets', ho.token).send({ file_ids: ids }).expect(201)).body,
    );
    const sixth = await photo(ho.token, 'ok');
    const full = await api('post', `/rooms/photo-sets/${set.id}/photos`, ho.token).send({
      file_id: sixth,
    });
    expect(full.status).toBe(409);
    expect(code(full.body).details).toEqual({ reason: 'full' });
    const again = await api('post', '/rooms/photo-sets', ho.token).send({ file_ids: [ids[0]] });
    expect(again.status).toBe(400);
    const theirs = await photo(other.token, 'ok');
    await api('post', '/rooms/photo-sets', ho.token)
      .send({ file_ids: [theirs] })
      .expect(404);
    await api('get', `/rooms/photo-sets/${set.id}`, other.token).expect(404);
    await api('get', '/rooms/photo-sets', pro.token).expect(403);
  });

  it('moves the main view, removes a photo with its stored copy, and deletes the room', async () => {
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => photo(ho.token, 'ok')));
    const set = RoomPhotoSet.parse(
      (
        await api('post', '/rooms/photo-sets', ho.token)
          .send({ file_ids: [a, b, c] })
          .expect(201)
      ).body,
    );
    const moved = RoomPhotoSet.parse(
      (
        await api('patch', `/rooms/photo-sets/${set.id}`, ho.token)
          .send({ main_file_id: c })
          .expect(200)
      ).body,
    );
    expect(moved.photos.find((p) => p.is_main)!.file_id).toBe(c);
    const removed = RoomPhotoSet.parse(
      (await api('delete', `/rooms/photo-sets/${set.id}/photos/${c}`, ho.token).expect(200)).body,
    );
    expect(removed.photos.map((p) => p.file_id)).toEqual([a, b]);
    expect(removed.photos.find((p) => p.is_main)!.file_id).toBe(a);
    const [gone] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${c!}`;
    expect(gone!.deleted).toBe(true);
    await api('delete', `/rooms/photo-sets/${set.id}/photos/${b}`, ho.token).expect(200);
    const last = await api('delete', `/rooms/photo-sets/${set.id}/photos/${a}`, ho.token);
    expect(last.status).toBe(409);
    await api('delete', `/rooms/photo-sets/${set.id}`, ho.token).expect(204);
    await api('get', `/rooms/photo-sets/${set.id}`, ho.token).expect(404);
  });

  it('reads all photos main view first, after every photo passed its check', async () => {
    const [a, b] = await Promise.all([photo(ho.token, 'ok'), photo(ho.token, 'ok')]);
    const set = RoomPhotoSet.parse(
      (
        await api('post', '/rooms/photo-sets', ho.token)
          .send({ file_ids: [a, b], main_file_id: b })
          .expect(201)
      ).body,
    );
    await check(ho.token, a).expect(200);
    const early = await api('post', `/rooms/photo-sets/${set.id}/reading`, ho.token).send({});
    expect(early.status).toBe(422);
    expect(code(early.body).code).toBe('FILE_NOT_READY');
    await check(ho.token, b).expect(200);
    const res = await api('post', `/rooms/photo-sets/${set.id}/reading`, ho.token)
      .send({})
      .expect(202);
    const run = AiRun.parse(res.body);
    const [row] = await h.db.sql<{ ids: string[] }[]>`
      SELECT input_file_ids AS ids FROM ai_runs WHERE id = ${run.id}`;
    expect(row!.ids).toEqual([b, a]);
    const again = RoomPhotoSet.parse(
      (await api('get', `/rooms/photo-sets/${set.id}`, ho.token).expect(200)).body,
    );
    expect(again.reading_run_id).toBe(run.id);
  });

  it('a warned photo anywhere in the room needs the warnings accepted', async () => {
    const [a, b] = await Promise.all([photo(ho.token, 'ok'), photo(ho.token, 'too-dark')]);
    const set = RoomPhotoSet.parse(
      (
        await api('post', '/rooms/photo-sets', ho.token)
          .send({ file_ids: [a, b] })
          .expect(201)
      ).body,
    );
    await check(ho.token, a).expect(200);
    await check(ho.token, b).expect(200);
    const res = await api('post', `/rooms/photo-sets/${set.id}/reading`, ho.token).send({});
    expect(res.status).toBe(422);
    expect(code(res.body).details).toEqual({ reason: 'warnings_not_accepted' });
    await api('post', `/rooms/photo-sets/${set.id}/reading`, ho.token)
      .send({ accept_warnings: true })
      .expect(202);
  });
});

describe('room findings (EC-008)', () => {
  async function finishedReading(): Promise<{ runId: string; setId: string }> {
    const a = await photo(ho.token, 'ok');
    const set = RoomPhotoSet.parse(
      (
        await api('post', '/rooms/photo-sets', ho.token)
          .send({ file_ids: [a] })
          .expect(201)
      ).body,
    );
    await check(ho.token, a).expect(200);
    const run = AiRun.parse(
      (await api('post', `/rooms/photo-sets/${set.id}/reading`, ho.token).send({}).expect(202))
        .body,
    );
    await h.db.sql`UPDATE ai_runs SET status = 'done', output = '{}'::jsonb, finished_at = now()
                    WHERE id = ${run.id}`;
    await h.db.sql`
      INSERT INTO room_findings (run_id, details, provenance)
      VALUES (${run.id}, ${JSON.stringify(FAKE_ROOM_DETAILS)}::jsonb,
              ${JSON.stringify({ source: 'photos', photo_count: 1, calibrated: false, measurements: 'none' })}::jsonb)
      ON CONFLICT (run_id) DO UPDATE SET user_edits = '{}'::jsonb`;
    // The same photo bytes within 10 minutes replay the same run (gateway dedupe), hence the upsert.
    return { runId: run.id, setId: set.id };
  }

  it('answers the findings with no-measurement provenance and the room it came from', async () => {
    const { runId, setId } = await finishedReading();
    const res = await api('get', `/rooms/readings/${runId}`, ho.token).expect(200);
    const f = RoomReadingFindings.parse(res.body);
    expect(f.set_id).toBe(setId);
    expect(f.details).toEqual(FAKE_ROOM_DETAILS);
    expect(f.provenance).toEqual({
      source: 'photos',
      photo_count: 1,
      calibrated: false,
      measurements: 'none',
    });
    expect(f.edits).toEqual({});
    await api('get', `/rooms/readings/${runId}`, other.token).expect(404);
  });

  it('stores corrections as the person’s own and refuses an unknown material', async () => {
    const { runId } = await finishedReading();
    const res = await api('patch', `/rooms/readings/${runId}`, ho.token)
      .send({
        walls_visible: 'three',
        openings: [{ kind: 'window' }],
        materials: [{ surface: 'floor', material: 'teak' }],
      })
      .expect(200);
    const f = RoomReadingFindings.parse(res.body);
    expect(f.edits.walls_visible).toBe('three');
    expect(f.edits.openings).toEqual([{ kind: 'window' }]);
    expect(f.edits.edited_at).toBeTruthy();
    expect(f.details).toEqual(FAKE_ROOM_DETAILS);
    const bad = await api('patch', `/rooms/readings/${runId}`, ho.token).send({
      materials: [{ surface: 'wall', material: 'not-a-material' }],
    });
    expect(bad.status).toBe(400);
  });

  it('keeps the room_analysis p2 schema equal to the RoomAnalysisV2 contract, inactive', async () => {
    const [row] = await h.db.sql<{ schema: unknown; active: boolean }[]>`
      SELECT schema, active FROM ai_prompts WHERE capability = 'room_analysis' AND version = 'p2'`;
    expect(row!.schema).toEqual(ROOM_ANALYSIS_V2_JSON_SCHEMA);
    expect(row!.active).toBe(false);
  });

  it('a reading made before EC-008 has no findings, not an error', async () => {
    const [legacy] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version,
                           input_hash, input_file_ids, params, progress, consent_version, data_left_india)
      VALUES (${ho.userId}, 'room_analysis', 'done', 'fake', 'fake-vision-1', 'local', 'p1', ${'a'.repeat(64)},
              ARRAY[]::uuid[], '{}'::jsonb, '{}'::jsonb, 'v1', false)
      RETURNING id`;
    const f = RoomReadingFindings.parse(
      (await api('get', `/rooms/readings/${legacy!.id}`, ho.token).expect(200)).body,
    );
    expect(f.details).toBeNull();
    expect(f.provenance).toBeNull();
    const res = await api('patch', `/rooms/readings/${legacy!.id}`, ho.token).send({
      walls_visible: 'two',
    });
    expect(res.status).toBe(409);
  });
});
