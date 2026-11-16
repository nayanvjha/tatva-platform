import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTAKE_FIXTURES } from '@tatva/ai';
import {
  AiRun,
  ErrorEnvelope,
  REDESIGN_RULES,
  RoomPhotoSet,
  RoomRedesign,
  RoomRedesignList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { sha, uploads } from './uploads';

/**
 * EC-009 AI room redesign (home design ecosystem Prompt 009). A redesign is a `room_redesign` run on
 * the gateway, started from a saved room (EC-008) and tied to a design project and version
 * (D-EC-0901); a revision is a child run from one variation; saving keeps one variation (D-EC-0906).
 * J-30's image calls are stood in for by writing `ai_run_outputs` rows as the worker does (the
 * editImage loop, retries and cancellation are covered in the worker tests).
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
let up: ReturnType<typeof uploads>;
let routes: Record<string, Record<string, unknown>>;
let providers: Record<string, Record<string, unknown>>;

const server = () => h.app.getHttpServer();
const FIXTURES = join(__dirname, 'ai/fixtures');
const okBytes = readFileSync(join(FIXTURES, INTAKE_FIXTURES.find((f) => f.name === 'ok')!.file));
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

/** Uploaded, completed and scanned clean, as J-12 leaves an `ai_input` photo. */
async function photo(token: string): Promise<string> {
  // A distinct byte at the end keeps every photo's sha256 apart (the gateway dedupes on it).
  const bytes = Buffer.concat([okBytes, Buffer.from(randomUUID())]);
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
  await h.db.sql`UPDATE files SET width = 2000, height = 1500 WHERE id = ${created.body.file_id}`;
  return created.body.file_id as string;
}

/** A saved room of `n` photos; the first is the main view. */
async function room(token: string, n = 2): Promise<{ setId: string; fileIds: string[] }> {
  const fileIds: string[] = [];
  for (let i = 0; i < n; i++) fileIds.push(await photo(token));
  const set = RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', token).send({ file_ids: fileIds }).expect(201)).body,
  );
  return { setId: set.id, fileIds };
}

/** The worker's result: `n` stored variations and the run done (as J-30 leaves it). */
async function finish(token: string, runId: string, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const fileId = await photo(token);
    await h.db.sql`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${runId}, ${i}, ${fileId})`;
    ids.push(fileId);
  }
  await h.db
    .sql`UPDATE ai_runs SET status = 'done', images_out = ${n}, finished_at = now() WHERE id = ${runId}`;
  return ids;
}

const start = (token: string, body: Record<string, unknown>) =>
  api('post', '/rooms/redesigns', token).send(body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  up = uploads(h);
  const member = memberFactory(h, '9881');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  pro = await member('Sana Kapoor', 'professional');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
  for (const p of [ho, other]) {
    await api('post', '/me/consents', p.token)
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect(201);
  }
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = r!.value;
  const [p] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  providers = p!.value;
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });
  await setting('ai.routes', routes);
  await setting('ai.providers', providers);
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('POST /rooms/redesigns (EC-009)', () => {
  it('answers not_set_up without a provider key and writes nothing (D-EC-02)', async () => {
    const { setId } = await room(ho.token);
    await setting('ai.routes', {
      ...routes,
      room_redesign: { ...routes.room_redesign, primary: 'gemini' },
    });
    // An enabled provider with no adapter in this environment: the staging state without a key.
    await setting('ai.providers', { ...providers, gemini: { ...providers.fake, enabled: true } });
    const [before] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    const res = await start(ho.token, { set_id: setId, description: 'warmer, more plants' });
    expect(res.status, JSON.stringify(res.body)).toBe(503);
    expect(code(res.body)).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'not_set_up' },
    });
    const [after] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    expect(after!.n).toBe(before!.n);
  });

  it('is 404 while ai_redesign is off', async () => {
    const { setId } = await room(ho.token);
    await setting('features.flags', { overrides: { ai_redesign: false } });
    expect(code((await start(ho.token, { set_id: setId }).expect(404)).body).code).toBe(
      'NOT_FOUND',
    );
  });

  it('starts a run from the main view, ties it to a new project at version 0', async () => {
    const { setId, fileIds } = await room(ho.token, 3);
    const [style] = await h.db.sql<{ id: string; name: string }[]>`
      INSERT INTO styles (slug, name, status, introduced_in)
      VALUES (${`warm-${randomUUID().slice(0, 8)}`}, 'Warm modern', 'active',
              (SELECT max(version) FROM taxonomy_versions))
      RETURNING id, name`;
    const res = await start(ho.token, {
      set_id: setId,
      description: 'Lighter and calmer, with more plants',
      style_id: style!.id,
      budget: 'moderate',
      keep: ['windows', 'flooring'],
      variations: 3,
    }).expect(202);
    const r = RoomRedesign.parse(res.body);
    expect(res.headers.location).toBe(`/api/v1/rooms/redesigns/${r.run.id}`);
    expect(r.run.capability).toBe('room_redesign');
    expect(r.base_version).toBe(0);
    expect(r.set_id).toBe(setId);
    expect(r.source_file_id).toBe(fileIds[0]);
    expect(r.request).toMatchObject({
      style_name: style!.name,
      budget: 'moderate',
      keep: ['windows', 'flooring'],
      area: null,
      variations: 3,
    });
    const [run] = await h.db.sql<{ input_file_ids: string[]; params: Record<string, unknown> }[]>`
      SELECT input_file_ids, params FROM ai_runs WHERE id = ${r.run.id}`;
    expect(run!.input_file_ids).toEqual(fileIds);
    expect(run!.params.concepts).toBe(3);
    const instruction = run!.params.instruction as string;
    expect(instruction.startsWith(REDESIGN_RULES)).toBe(true);
    expect(instruction).toContain(`Style: ${style!.name}.`);
    expect(instruction).toContain('Keep the windows, the flooring exactly as they are.');
    expect(instruction).toContain('Lighter and calmer, with more plants');
    // Budget is words only: no money figure reaches the model (D-EC-0903).
    expect(instruction).not.toMatch(/₹|rupee|lakh|\bRs\b/i);
    expect(instruction).toContain('A moderate change');
    const [project] = await h.db.sql<{ owner_user_id: string; room_type: string }[]>`
      SELECT owner_user_id, room_type::text FROM design_projects WHERE id = ${r.project_id}`;
    expect(project).toEqual({ owner_user_id: ho.userId, room_type: 'other' });
    const list = RoomRedesignList.parse(
      (await api('get', `/rooms/redesigns?project_id=${r.project_id}`, ho.token).expect(200)).body,
    );
    expect(list.items.map((i) => i.run.id)).toEqual([r.run.id]);
  });

  it('uses an own project at its current version, and refuses another member’s', async () => {
    const { setId } = await room(ho.token);
    const [mine] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type, current_version)
      VALUES (${ho.userId}, 'Living room', 'living', 2) RETURNING id`;
    const [theirs] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type)
      VALUES (${other.userId}, 'Theirs', 'living') RETURNING id`;
    await start(ho.token, { set_id: setId, project_id: theirs!.id, description: 'a' }).expect(404);
    const r = RoomRedesign.parse(
      (await start(ho.token, { set_id: setId, project_id: mine!.id, description: 'b' }).expect(202))
        .body,
    );
    expect(r).toMatchObject({
      project_id: mine!.id,
      project_title: 'Living room',
      base_version: 2,
    });
  });

  it('refuses an unknown style, markup and too many variations', async () => {
    const { setId } = await room(ho.token);
    const style = await start(ho.token, { set_id: setId, style_id: randomUUID() }).expect(400);
    expect(code(style.body).code).toBe('VALIDATION_FAILED');
    await start(ho.token, { set_id: setId, description: '<b>bold</b>' }).expect(400);
    await start(ho.token, { set_id: setId, variations: 5 }).expect(400);
    await start(ho.token, { set_id: setId, keep: ['windows', 'windows'] }).expect(400);
  });

  it('strips a phone number from the description before it is stored or sent', async () => {
    const { setId } = await room(ho.token);
    const r = RoomRedesign.parse(
      (
        await start(ho.token, {
          set_id: setId,
          description: 'Call me on 9876543210 about a teak wall',
        }).expect(202)
      ).body,
    );
    expect(r.request.description).not.toContain('9876543210');
    const [run] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${r.run.id}`;
    expect(run!.params.instruction as string).not.toContain('9876543210');
  });

  it('is for homeowners, and a saved room of another member is not found', async () => {
    const { setId } = await room(ho.token);
    await start(pro.token, { set_id: setId }).expect(403);
    await start(other.token, { set_id: setId }).expect(404);
  });
});

describe('revise and save (EC-009)', () => {
  it('revises one part of a variation as a child run in the same project', async () => {
    const { setId } = await room(ho.token);
    const parent = RoomRedesign.parse(
      (await start(ho.token, { set_id: setId, description: 'Scandinavian' }).expect(202)).body,
    );
    const [first] = await finish(ho.token, parent.run.id, 2);
    const stranger = await photo(ho.token);
    const bad = await api('post', `/rooms/redesigns/${parent.run.id}/revise`, ho.token)
      .send({ from_file_id: stranger, description: 'a rug' })
      .expect(400);
    expect(code(bad.body).code).toBe('VALIDATION_FAILED');
    const child = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${parent.run.id}/revise`, ho.token)
          .send({ from_file_id: first, description: 'a jute rug here', area: 'bottom_left' })
          .expect(202)
      ).body,
    );
    expect(child).toMatchObject({
      parent_run_id: parent.run.id,
      project_id: parent.project_id,
      source_file_id: first,
      request: { area: 'bottom_left', variations: 1 },
    });
    const [run] = await h.db.sql<{ input_file_ids: string[]; params: Record<string, unknown> }[]>`
      SELECT input_file_ids, params FROM ai_runs WHERE id = ${child.run.id}`;
    expect(run!.input_file_ids).toEqual([first]);
    expect(run!.params.instruction as string).toContain(
      'Change only the bottom left part of the photo.',
    );
    // A revision needs words.
    await api('post', `/rooms/redesigns/${parent.run.id}/revise`, ho.token)
      .send({ from_file_id: first, description: '' })
      .expect(400);
  });

  it('keeps one variation in the project, and a later choice replaces it', async () => {
    const { setId } = await room(ho.token);
    const r = RoomRedesign.parse(
      (await start(ho.token, { set_id: setId, description: 'Warm minimal' }).expect(202)).body,
    );
    const [a, b] = await finish(ho.token, r.run.id, 2);
    await api('post', `/rooms/redesigns/${r.run.id}/save`, ho.token)
      .send({ file_id: randomUUID() })
      .expect(400);
    const saved = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${r.run.id}/save`, ho.token)
          .send({ file_id: a })
          .expect(200)
      ).body,
    );
    expect(saved.saved_file_id).toBe(a);
    expect(saved.saved_at).not.toBeNull();
    expect(saved.run.outputs.find((o) => o.file_id === a)!.kept).toBe(true);
    const again = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${r.run.id}/save`, ho.token)
          .send({ file_id: b })
          .expect(200)
      ).body,
    );
    expect(again.saved_file_id).toBe(b);
    const run = AiRun.parse((await api('get', `/ai/runs/${r.run.id}`, ho.token).expect(200)).body);
    expect(run.outputs.filter((o) => o.kept)).toHaveLength(2);
  });

  it('another member cannot read, revise or save it', async () => {
    const { setId } = await room(ho.token);
    const r = RoomRedesign.parse(
      (await start(ho.token, { set_id: setId, description: 'Boho' }).expect(202)).body,
    );
    const [a] = await finish(ho.token, r.run.id, 1);
    await api('get', `/rooms/redesigns/${r.run.id}`, other.token).expect(404);
    await api('post', `/rooms/redesigns/${r.run.id}/save`, other.token)
      .send({ file_id: a })
      .expect(404);
    await api('post', `/rooms/redesigns/${r.run.id}/revise`, other.token)
      .send({ from_file_id: a, description: 'x' })
      .expect(404);
  });
});
