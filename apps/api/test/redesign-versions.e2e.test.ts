import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTAKE_FIXTURES } from '@tatva/ai';
import {
  ErrorEnvelope,
  RedesignVersion,
  RedesignVersionList,
  RoomPhotoSet,
  RoomRedesign,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { sha, uploads } from './uploads';

/**
 * EC-011 versions of a room redesign (home design ecosystem Prompt 011). The person's photo is the
 * first version, every kept variation is another, restore moves the current pointer with a check
 * that nothing changed meanwhile, duplicate starts a new project, and notes are the person's own.
 * Versions are never overwritten (D-EC-1101). J-30's results are written as the worker leaves them.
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
  h = await createHarness({ valkeyDb: 11 });
  up = uploads(h);
  const member = memberFactory(h, '9883');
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

const versions = async (token: string, projectId: string) =>
  RedesignVersionList.parse(
    (await api('get', `/rooms/projects/${projectId}/versions`, token).expect(200)).body,
  );

/** A finished redesign of a fresh room, with `n` variations. */
async function made(token: string, n = 2) {
  const { setId, fileIds } = await room(token, 1);
  const r = RoomRedesign.parse(
    (await start(token, { set_id: setId, variations: n }).expect(202)).body,
  );
  const outputs = await finish(token, r.run.id, n);
  return { photo: fileIds[0]!, runId: r.run.id, projectId: r.project_id, outputs };
}

const keep = (token: string, runId: string, fileId: string) =>
  api('post', `/rooms/redesigns/${runId}/save`, token).send({ file_id: fileId }).expect(200);

describe('redesign versions (EC-011)', () => {
  it('the photo is version 1 and current; each kept design is a new current version, nothing replaced', async () => {
    const d = await made(ho.token);
    let t = await versions(ho.token, d.projectId);
    expect(t.items.map((v) => [v.number, v.kind, v.file_id, v.made_with_ai])).toEqual([
      [1, 'original', d.photo, false],
    ]);
    expect(t.current_version_id).toBe(t.items[0]!.id);

    await keep(ho.token, d.runId, d.outputs[0]!);
    await keep(ho.token, d.runId, d.outputs[1]!);
    await keep(ho.token, d.runId, d.outputs[0]!); // the same image again: no new version
    t = await versions(ho.token, d.projectId);
    expect(t.items.map((v) => [v.number, v.kind, v.file_id])).toEqual([
      [1, 'original', d.photo],
      [2, 'ai_redesign', d.outputs[0]],
      [3, 'ai_redesign', d.outputs[1]],
    ]);
    expect(t.items.every((v) => v.original_file_id === d.photo)).toBe(true);
    expect(t.items[1]!.made_with_ai).toBe(true);
    // Keeping an image already in the timeline makes it current again.
    expect(t.current_version_id).toBe(t.items[1]!.id);
    expect(t.items.filter((v) => v.is_current)).toHaveLength(1);
  });

  it('a kept revision points back to the version it came from and keeps the first photo as "before"', async () => {
    const d = await made(ho.token);
    await keep(ho.token, d.runId, d.outputs[0]!);
    const child = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${d.runId}/revise`, ho.token)
          .send({ from_file_id: d.outputs[0], description: 'a tall plant', area: 'top_left' })
          .expect(202)
      ).body,
    );
    const [out] = await finish(ho.token, child.run.id, 1);
    await keep(ho.token, child.run.id, out!);
    const t = await versions(ho.token, d.projectId);
    const v2 = t.items.find((v) => v.file_id === d.outputs[0])!;
    const v3 = t.items.find((v) => v.file_id === out)!;
    expect(v3.source_version_id).toBe(v2.id);
    expect(v3.original_file_id).toBe(d.photo);
    expect(v3.number).toBe(3);
  });

  it('a revision from a design that was never kept still knows the first photo', async () => {
    const d = await made(ho.token);
    const child = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${d.runId}/revise`, ho.token)
          .send({ from_file_id: d.outputs[1], description: 'warmer' })
          .expect(202)
      ).body,
    );
    const [out] = await finish(ho.token, child.run.id, 1);
    await keep(ho.token, child.run.id, out!);
    const v = (await versions(ho.token, d.projectId)).items.find((x) => x.file_id === out)!;
    expect(v.original_file_id).toBe(d.photo);
    expect(v.source_version_id).toBeNull();
  });

  it('restore moves the current version and keeps every version; a stale view gets 409 and changes nothing', async () => {
    const d = await made(ho.token);
    await keep(ho.token, d.runId, d.outputs[0]!);
    let t = await versions(ho.token, d.projectId);
    const [v1, v2] = t.items;
    t = RedesignVersionList.parse(
      (
        await api('post', `/rooms/versions/${v1!.id}/restore`, ho.token)
          .send({ expected_current_version_id: v2!.id })
          .expect(200)
      ).body,
    );
    expect(t.current_version_id).toBe(v1!.id);
    expect(t.items).toHaveLength(2);
    // Another device still thinks version 2 is current.
    const stale = await api('post', `/rooms/versions/${v2!.id}/restore`, ho.token)
      .send({ expected_current_version_id: v2!.id })
      .expect(409);
    expect(code(stale.body).code).toBe('DESIGN_VERSION_CONFLICT');
    expect((await versions(ho.token, d.projectId)).current_version_id).toBe(v1!.id);
  });

  it('a note is set, trimmed and cleared; markup and long notes are refused', async () => {
    const d = await made(ho.token);
    const [v1] = (await versions(ho.token, d.projectId)).items;
    const set = RedesignVersion.parse(
      (
        await api('patch', `/rooms/versions/${v1!.id}`, ho.token)
          .send({ note: '  Mum likes this one  ' })
          .expect(200)
      ).body,
    );
    expect(set.note).toBe('Mum likes this one');
    const cleared = RedesignVersion.parse(
      (await api('patch', `/rooms/versions/${v1!.id}`, ho.token).send({ note: '' }).expect(200))
        .body,
    );
    expect(cleared.note).toBeNull();
    await api('patch', `/rooms/versions/${v1!.id}`, ho.token)
      .send({ note: '<b>x</b>' })
      .expect(400);
    await api('patch', `/rooms/versions/${v1!.id}`, ho.token)
      .send({ note: 'x'.repeat(501) })
      .expect(400);
  });

  it('duplicate starts a new project from a version; the old project is untouched', async () => {
    const d = await made(ho.token);
    await keep(ho.token, d.runId, d.outputs[1]!);
    const before = await versions(ho.token, d.projectId);
    const v2 = before.items[1]!;
    await api('patch', `/rooms/versions/${v2.id}`, ho.token).send({ note: 'try blue' }).expect(200);
    const copy = RedesignVersionList.parse(
      (await api('post', `/rooms/versions/${v2.id}/duplicate`, ho.token).send({}).expect(201)).body,
    );
    expect(copy.project_id).not.toBe(d.projectId);
    expect(copy.project_title).toBe('Copy of Room redesign');
    expect(copy.items.map((v) => [v.number, v.kind, v.file_id, v.made_with_ai, v.note])).toEqual([
      [1, 'copy', d.outputs[1], true, 'try blue'],
    ]);
    expect(copy.items[0]!.original_file_id).toBe(d.photo);
    expect(copy.items[0]!.source_version_id).toBe(v2.id);
    expect(copy.current_version_id).toBe(copy.items[0]!.id);
    const after = await versions(ho.token, d.projectId);
    expect(after.items.map((v) => v.id)).toEqual(before.items.map((v) => v.id));
    const named = RedesignVersionList.parse(
      (
        await api('post', `/rooms/versions/${v2.id}/duplicate`, ho.token)
          .send({ title: 'Blue bedroom' })
          .expect(201)
      ).body,
    );
    expect(named.project_title).toBe('Blue bedroom');
  });

  it('another member cannot see, restore, note or duplicate; a professional is refused; off is 404', async () => {
    const d = await made(ho.token);
    const [v1] = (await versions(ho.token, d.projectId)).items;
    await api('get', `/rooms/projects/${d.projectId}/versions`, other.token).expect(404);
    await api('post', `/rooms/versions/${v1!.id}/restore`, other.token)
      .send({ expected_current_version_id: null })
      .expect(404);
    await api('patch', `/rooms/versions/${v1!.id}`, other.token).send({ note: 'x' }).expect(404);
    await api('post', `/rooms/versions/${v1!.id}/duplicate`, other.token).send({}).expect(404);
    await api('get', `/rooms/projects/${d.projectId}/versions`, pro.token).expect(403);
    await setting('features.flags', { overrides: { ai_redesign: false } });
    await api('get', `/rooms/projects/${d.projectId}/versions`, ho.token).expect(404);
  });

  it('versions work without a provider key: nothing here calls the AI', async () => {
    const d = await made(ho.token);
    await keep(ho.token, d.runId, d.outputs[0]!);
    // No provider enabled on the redesign route: starting a redesign would now say not_set_up.
    await setting('ai.routes', {
      ...routes,
      room_redesign: { ...routes.room_redesign, primary: 'gemini' },
    });
    await setting('ai.providers', { ...providers, gemini: { ...providers.fake, enabled: true } });
    const t = await versions(ho.token, d.projectId);
    await api('post', `/rooms/versions/${t.items[0]!.id}/restore`, ho.token)
      .send({ expected_current_version_id: t.current_version_id })
      .expect(200);
  });
});
