import { randomUUID } from 'node:crypto';
import {
  AddBoardItemResult,
  ErrorEnvelope,
  HomeProjectDetail,
  HomeProjectSteps,
  ProjectAsset,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * MVP-T32.02 project isolation, plus the session and limit checks of MVP-T32.01 and .04. Two
 * homeowners, A and B, each own a project with a picture, a step and a board. A works only through
 * A's own parent ids; every child id, body id or file id that belongs to B answers 404 and B's row is
 * left exactly as it was. (The stranger-on-the-parent case is covered by project-access,
 * workspace-authz and the per-module suites; this file covers mixed parent and child ids.)
 */
let h: Harness;
const PREFIX = '97566';
const server = () => h.app.getHttpServer();
type Who = { token: string; userId: string };
let a: Who;
let b: Who;
let late: Who;
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)).redirects(0),
  post: (p: string, body: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(body);
  },
  patch: (p: string, body: object) =>
    request(server()).patch(`/api/v1${p}`).set(bearer(t)).send(body),
  del: (p: string) => request(server()).delete(`/api/v1${p}`).set(bearer(t)),
});
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

async function picture(who: Who): Promise<string> {
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, visibility, variants)
    VALUES (${f}, ${who.userId}, 'ai_input', ${`files/${f}/original.jpg`}, 'image/jpeg', 1000, 1200, 800,
            'clean', 'pending', true, now(), 'user_upload', 'private',
            ${JSON.stringify({ display: `files/${f}/display.jpg`, thumb: `files/${f}/thumb.jpg` })}::jsonb)`;
  return f;
}

interface Seeded {
  project: string;
  file: string;
  asset: string;
  step: string;
  board: string;
  item: string;
}

async function seed(who: Who, name: string): Promise<Seeded> {
  const project = HomeProjectDetail.parse(
    (await as(who.token).post('/home-projects', { name }).expect(201)).body,
  ).id;
  const file = await picture(who);
  const asset = ProjectAsset.parse(
    (
      await as(who.token)
        .post(
          `/home-projects/${project}/assets`,
          { kind: 'file', file_id: file, title: `${name} photo` },
          randomUUID(),
        )
        .expect(201)
    ).body,
  ).id;
  const steps = HomeProjectSteps.parse(
    (
      await as(who.token)
        .post(`/home-projects/${project}/steps`, { title: `${name} step` })
        .expect(201)
    ).body,
  );
  const step = steps.items.find((s) => s.title === `${name} step`)!.id;
  const board = (
    (
      await as(who.token)
        .post('/boards', { name: `${name} board` }, randomUUID())
        .expect(201)
    ).body as { id: string }
  ).id;
  const item = AddBoardItemResult.parse(
    (
      await as(who.token)
        .post(`/boards/${board}/items`, { kind: 'note', note_text: `${name} note` }, randomUUID())
        .expect(201)
    ).body,
  ).item.id;
  return { project, file, asset, step, board, item };
}

let A: Seeded;
let B: Seeded;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  const make = memberFactory(h, PREFIX);
  a = await make('Asha Rao', 'homeowner');
  b = await make('Bela Sen', 'homeowner');
  late = await make('Lata Iyer', 'homeowner');
  await h.valkey.flushdb();
  for (const f of ['plan_studio', 'project_spine', 'canvas_web', 'project_record', 'boards'])
    await setFlag(`features.${f}`, true);
  A = await seed(a, 'Asha home');
  B = await seed(b, 'Bela home');
});
afterAll(async () => {
  await h?.close();
});

describe('project isolation: A parent ids with B child ids', () => {
  it('project assets: rename, cover, picture and remove refuse B asset, which stays as it was', async () => {
    const path = `/home-projects/${A.project}/assets/${B.asset}`;
    expect((await as(a.token).patch(path, { title: 'Taken' })).status).toBe(404);
    expect((await as(a.token).post(`${path}/cover`)).status).toBe(404);
    const img = await as(a.token).get(`${path}/image?variant=thumb`);
    expect(img.status).toBe(404);
    expect(img.headers.location).toBeUndefined();
    expect((await as(a.token).del(path)).status).toBe(404);
    const [row] = await h.db.sql<{ project_id: string; title: string; deleted_at: Date | null }[]>`
      SELECT project_id, title, deleted_at FROM project_assets WHERE id = ${B.asset}`;
    expect(row).toEqual({ project_id: B.project, title: 'Bela home photo', deleted_at: null });
  });

  it('project steps: tick and remove refuse B step, which stays as it was', async () => {
    const path = `/home-projects/${A.project}/steps/${B.step}`;
    expect((await as(a.token).patch(path, { done: true })).status).toBe(404);
    expect((await as(a.token).del(path)).status).toBe(404);
    const steps = HomeProjectSteps.parse(
      (await as(b.token).get(`/home-projects/${B.project}/steps`).expect(200)).body,
    );
    expect(steps.items.find((s) => s.id === B.step)).toMatchObject({ done: false });
  });

  it('boards: edit and remove refuse B item; moving A item onto B board is refused', async () => {
    const path = `/boards/${A.board}/items/${B.item}`;
    expect((await as(a.token).patch(path, { note_text: 'Taken' })).status).toBe(404);
    expect((await as(a.token).del(path)).status).toBe(404);
    const moved = await as(a.token).patch(`/boards/${A.board}/items/${A.item}`, {
      move_to_board_id: B.board,
    });
    expect(moved.status).toBe(404);
    const rows = await h.db.sql<{ id: string; board_id: string; note_text: string }[]>`
      SELECT id, board_id, note_text FROM board_items WHERE id IN (${A.item}, ${B.item}) ORDER BY note_text`;
    expect(rows).toEqual([
      { id: A.item, board_id: A.board, note_text: 'Asha home note' },
      { id: B.item, board_id: B.board, note_text: 'Bela home note' },
    ]);
  });

  it('files: B picture cannot be added to A project, read or removed by A', async () => {
    const added = await as(a.token).post(
      `/home-projects/${A.project}/assets`,
      { kind: 'file', file_id: B.file, title: 'Not mine' },
      randomUUID(),
    );
    expect(added.status).toBe(404);
    const [count] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_assets WHERE file_id = ${B.file}`;
    expect(count?.n).toBe(1);
    const read = await as(a.token).get(`/files/${B.file}?variant=display`);
    expect(read.status).toBe(404);
    expect(read.headers.location).toBeUndefined();
    expect((await as(a.token).get(`/files/${B.file}/link?variant=display`)).status).toBe(404);
    expect((await as(a.token).get(`/files/${B.file}/status`)).status).toBe(404);
    expect((await as(a.token).del(`/files/${B.file}`)).status).toBe(404);
    const [file] = await h.db.sql<{ deleted_at: Date | null }[]>`
      SELECT deleted_at FROM files WHERE id = ${B.file}`;
    expect(file!.deleted_at).toBeNull();
  });
});

describe('sessions (MVP-T32.01)', () => {
  it('a member session past its expiry answers 401 SESSION_EXPIRED', async () => {
    await as(late.token).get('/me').expect(200);
    // sessions_expiry_ck needs expires_at > created_at, so the row is moved back an hour first.
    await h.db.sql`
      UPDATE sessions
         SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 second'
       WHERE user_id = ${late.userId}`;
    // The resolved-session cache would otherwise serve the old expiry for up to five minutes.
    await h.valkey.flushdb();
    const r = await as(late.token).get('/me');
    expect(r.status).toBe(401);
    expect(codeOf(r.body)).toBe('SESSION_EXPIRED');
  });
});

describe('limits (MVP-T32.04)', () => {
  /** Empties a route bucket for the member, as if the limit had just been spent. */
  const spend = (bucket: string, who: Who) =>
    h.valkey.hset(`rl:${bucket}:u:${who.userId}`, 'tokens', '0', 'ts', String(Date.now()));

  it('uploads: POST /files past L-16 answers 429 RATE_LIMITED with Retry-After', async () => {
    await h.valkey.flushdb();
    await spend('L-16', a);
    const r = await as(a.token).post('/files', {
      purpose: 'board_photo',
      mime: 'image/jpeg',
      size_bytes: 1000,
      sha256: 'a'.repeat(64),
    });
    expect(r.status).toBe(429);
    expect(codeOf(r.body)).toBe('RATE_LIMITED');
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    await h.valkey.flushdb();
  });

  it('Tatva AI: a workspace write past L-41 answers 429 RATE_LIMITED with Retry-After', async () => {
    await h.valkey.flushdb();
    await spend('L-41', a);
    const r = await as(a.token).post('/workspace/projects', { title: 'Kitchen' }, randomUUID());
    expect(r.status).toBe(429);
    expect(codeOf(r.body)).toBe('RATE_LIMITED');
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    await h.valkey.flushdb();
  });
});
