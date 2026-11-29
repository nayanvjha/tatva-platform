import { randomUUID } from 'node:crypto';
import { ErrorEnvelope, RedesignExport } from '@tatva/contracts';
import { REDESIGN_EXPORT_JOB } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { redesignExportFileName } from '../src/modules/ai/redesign-exports.service';
import { EXPORT_JOBS } from '../src/infra/infra.module';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * EC-011a redesign exports (spec EC-R-11; D-EC-11A01 to D-EC-11A06) against the real database and
 * Valkey. The versions are written directly (no upload, so the local file store is not needed), and
 * the worker's "ready" is written directly, as the board and plan export tests do; J-41 itself is
 * proved in the worker's redesign-export test.
 */

let h: Harness;
let jobs: Queue;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
let projectId: string;
let aiVersion: string;
let photoVersion: string;

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const api = (method: 'get' | 'post' | 'delete', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

async function file(owner: string, purpose: 'cover' | 'ai_output', source?: string) {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status, source_kind, source_file_id, derivation)
    VALUES (${owner}, ${purpose}, ${`files/${randomUUID()}/original`}, 'image/jpeg', 1000, 'clean', true,
            'approved', ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'}, ${source ?? null},
            ${purpose === 'ai_output' ? 'ai_output' : null})
    RETURNING id`;
  return f!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  jobs = h.app.get<Queue>(EXPORT_JOBS);
  // `ai_redesign` is backed by the AI switch and the redesign capability, as the versions test
  // sets them; no provider is called here.
  const setting = (key: string, value: unknown) =>
    h.db.sql`INSERT INTO settings (key, value, description)
             VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });
  const member = memberFactory(h, '98931');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  pro = await member('Sana Kapoor', 'professional');
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type)
    VALUES (${ho.userId}, 'Our living/room', 'living') RETURNING id`;
  projectId = p!.id;
  const photo = await file(ho.userId, 'cover');
  const ai = await file(ho.userId, 'ai_output', photo);
  const [v1] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${projectId}, ${ho.userId}, 1, 'original', ${photo}, ${photo}, false) RETURNING id`;
  photoVersion = v1!.id;
  const [v2] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${projectId}, ${ho.userId}, 2, 'ai_redesign', ${ai}, ${photo}, true) RETURNING id`;
  aiVersion = v2!.id;
});

afterAll(async () => {
  await h?.close();
});

describe('EC-011a redesign exports', () => {
  it('names the file safely after the project and version', () => {
    expect(redesignExportFileName('Our living/room', 2, 'image')).toBe(
      'Our living room, version 2, Made with Tatva AI.png',
    );
    expect(redesignExportFileName('  ', 3, 'before_after')).toBe(
      'Room design, version 3 before and after, Made with Tatva AI.png',
    );
  });

  it('queues J-41 once per kind and returns the active export to a second request', async () => {
    const first = await api('post', `/rooms/versions/${aiVersion}/exports`, ho.token)
      .send({ kind: 'image' })
      .expect(201);
    const exp = RedesignExport.parse(first.body);
    expect(exp).toMatchObject({
      version_id: aiVersion,
      project_id: projectId,
      kind: 'image',
      status: 'queued',
      stage: 'queued',
      url: null,
      width: null,
      file_name: 'Our living room, version 2, Made with Tatva AI.png',
    });
    const job = await jobs.getJob(`j41-${exp.id}`);
    expect(job?.name).toBe(REDESIGN_EXPORT_JOB);
    // ARD 13: the API request id travels with the job (D-ARD-20).
    expect(job?.data).toMatchObject({ export_id: exp.id });
    expect(job?.data.request_id).toMatch(/^[0-9a-f-]{36}$/);
    const again = await api('post', `/rooms/versions/${aiVersion}/exports`, ho.token)
      .send({ kind: 'image' })
      .expect(200);
    expect(again.body.id).toBe(exp.id);
    // Another kind is its own export.
    const pair = await api('post', `/rooms/versions/${aiVersion}/exports`, ho.token)
      .send({ kind: 'before_after' })
      .expect(201);
    expect(pair.body.id).not.toBe(exp.id);
    expect(pair.body.file_name).toBe(
      'Our living room, version 2 before and after, Made with Tatva AI.png',
    );
  });

  it('hands out a signed PNG link once ready, never a storage key', async () => {
    const [row] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM redesign_exports WHERE version_id = ${aiVersion} AND kind = 'image'`;
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status, derivation, source_file_id)
      SELECT ${ho.userId}, 'redesign_export', ${`exports/redesigns/${row!.id}.png`}, 'image/png', 52000,
             'clean', true, 'approved', 'redesign_export', file_id
        FROM redesign_versions WHERE id = ${aiVersion}
      RETURNING id`;
    await h.db.sql`
      UPDATE redesign_exports SET status = 'ready', stage = 'ready', file_id = ${f!.id}, width = 1600,
                                  height = 1200, byte_size = 52000 WHERE id = ${row!.id}`;
    const got = RedesignExport.parse(
      (await api('get', `/rooms/exports/${row!.id}`, ho.token).expect(200)).body,
    );
    expect(got).toMatchObject({ status: 'ready', width: 1600, height: 1200, byte_size: 52000 });
    expect(got.url).toMatch(/^https?:\/\//);
    expect(got.url).toContain('response-content-type=image%2Fpng');
    expect(got.url_expires_at).not.toBeNull();
    expect(JSON.stringify(got)).not.toContain('"storage_key"');
  });

  it('refuses a version not made with AI with 409', async () => {
    const res = await api('post', `/rooms/versions/${photoVersion}/exports`, ho.token)
      .send({ kind: 'image' })
      .expect(409);
    expect(code(res.body)).toBe('REDESIGN_EXPORT_NOT_AI');
  });

  it('validates the kind', async () => {
    await api('post', `/rooms/versions/${aiVersion}/exports`, ho.token)
      .send({ kind: 'video' })
      .expect(400);
  });

  it('stops a running export and keeps the row cancelled for the sweep', async () => {
    const [pair] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM redesign_exports WHERE version_id = ${aiVersion} AND kind = 'before_after'`;
    await api('delete', `/rooms/exports/${pair!.id}`, ho.token).expect(204);
    const [r] = await h.db.sql<{ status: string; failure_reason: string }[]>`
      SELECT status, failure_reason FROM redesign_exports WHERE id = ${pair!.id}`;
    expect(r).toEqual({ status: 'cancelled', failure_reason: 'cancelled' });
    // A cancelled export frees the slot for a new one.
    await api('post', `/rooms/versions/${aiVersion}/exports`, ho.token)
      .send({ kind: 'before_after' })
      .expect(201);
  });

  it('removes a finished export at once', async () => {
    const [failed] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind, status, stage,
                                    failure_reason)
      VALUES (${aiVersion}, ${projectId}, ${ho.userId}, 'image', 'failed', 'failed', 'render')
      RETURNING id`;
    await api('delete', `/rooms/exports/${failed!.id}`, ho.token).expect(204);
    expect(await h.db.sql`SELECT 1 FROM redesign_exports WHERE id = ${failed!.id}`).toHaveLength(0);
    await api('get', `/rooms/exports/${failed!.id}`, ho.token).expect(404);
  });

  it('is the owner only; a professional is refused; off is 404', async () => {
    const [row] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM redesign_exports WHERE version_id = ${aiVersion} AND kind = 'image'`;
    await api('post', `/rooms/versions/${aiVersion}/exports`, other.token)
      .send({ kind: 'image' })
      .expect(404);
    await api('get', `/rooms/exports/${row!.id}`, other.token).expect(404);
    await api('delete', `/rooms/exports/${row!.id}`, other.token).expect(404);
    await api('post', `/rooms/versions/${aiVersion}/exports`, pro.token)
      .send({ kind: 'image' })
      .expect(403);
    await h.db.sql`
      INSERT INTO settings (key, value, description)
      VALUES ('features.flags', '{"overrides":{"ai_redesign":false}}'::jsonb, 'test')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    await api('get', `/rooms/exports/${row!.id}`, ho.token).expect(404);
    await api('post', `/rooms/versions/${aiVersion}/exports`, ho.token)
      .send({ kind: 'image' })
      .expect(404);
  });
});
