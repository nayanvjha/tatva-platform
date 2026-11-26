import { createHash, randomUUID } from 'node:crypto';
import { AiRegistry, FakeAdapter } from '@tatva/ai';
import { ErrorEnvelope, RoomPhotoSet, WorkspaceProject, WorkspaceRun } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 08: member reference pictures on the workspace API. Pictures are file rows as J-12 leaves them
 * (clean `ai_reference`), so nothing here writes to object storage except the in-memory store the
 * in-process J-30 reads (local SeaweedFS hangs).
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let routes: Record<string, Record<string, unknown>>;
let providers: Record<string, Record<string, unknown>>;
let aiNotice: string;

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

async function file(
  owner: string,
  purpose: 'ai_input' | 'ai_reference' | 'ai_output' = 'ai_reference',
  size = { width: 1200, height: 900 },
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 2048, ${size.width}, ${size.height},
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function newProject(m: { token: string; userId: string }): Promise<WorkspaceProject> {
  const files = [await file(m.userId, 'ai_input')];
  const set = RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', m.token).send({ file_ids: files }).expect(201)).body,
  );
  const res = await api('post', '/workspace/projects', m.token)
    .send({ source_photo_set_id: set.id })
    .expect(201);
  return WorkspaceProject.parse(res.body);
}

const add = (token: string, projectId: string, fileId: string, role = 'style') =>
  api('post', `/workspace/projects/${projectId}/references`, token).send({ file_id: fileId, role });

async function aiConsent(token: string) {
  const res = await api('post', '/me/consents', token).send({
    action: 'given',
    consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }],
  });
  if (res.status >= 300) throw new Error(`consent ${res.status}`);
}

const refRuns = (userId: string) =>
  h.db.sql<{ id: string; params: { member_references?: unknown[] } }[]>`
    SELECT id, params FROM ai_runs WHERE user_id = ${userId} AND capability = 'reference_analysis'
     ORDER BY created_at`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const member = memberFactory(h, '98771');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other]) await aiConsent(m.token);
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_spec: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
    reference_analysis: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  };
  const [p] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  providers = { ...p!.value, fake: { enabled: true } };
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
    design_spec: true,
    reference_analysis: true,
  });
  await setting('ai.routes', routes);
  await setting('ai.providers', providers);
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.workspace', {
    max_concepts: 4,
    max_references: 3,
    prompt_max_chars: 1000,
    edit_feather_px: 8,
  });
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('upload purpose gate (task 8)', () => {
  const create = (token: string) =>
    api('post', '/files', token).send({
      purpose: 'ai_reference',
      mime: 'image/jpeg',
      size_bytes: 1000,
      sha256: 'a'.repeat(64),
    });
  it('is refused while the references flag is off and the AI area is off', async () => {
    await setting('features.flags', { overrides: { ai_workspace_references: false } });
    expect(code((await create(ho.token).expect(403)).body).code).toBe('FILE_PURPOSE_NOT_ALLOWED');
    await setting('features.flags', { overrides: {} });
    await setting('features.ai', { enabled: false });
    expect(code((await create(ho.token).expect(403)).body).code).toBe('FILE_PURPOSE_NOT_ALLOWED');
  });
  it('is not refused for the purpose when everything is on (room_analysis off too)', async () => {
    await setting('ai.capabilities', {
      room_analysis: false,
      room_redesign: false,
      reference_analysis: true,
    });
    const res = await create(ho.token);
    if (res.status >= 400) expect(code(res.body).code).not.toBe('FILE_PURPOSE_NOT_ALLOWED');
  });
});

describe('file status (task 8)', () => {
  it('a scanned, stripped inspiration picture reads ready for its owner (moderation stays pending)', async () => {
    const f = await file(ho.userId);
    const res = await api('get', `/files/${f}/status`, ho.token).expect(200);
    expect(res.body).toMatchObject({
      purpose: 'ai_reference',
      ready: true,
      moderation_status: 'pending',
    });
    const room = await file(ho.userId, 'ai_input');
    expect((await api('get', `/files/${room}/status`, ho.token).expect(200)).body.ready).toBe(
      false,
    );
  });
});

describe('reference routes', () => {
  it('adds, shows in the payload, patches the role and deletes with the picture', async () => {
    const p = await newProject(ho);
    expect(p.references_state).toBe('on');
    const f = await file(ho.userId);
    const res = await add(ho.token, p.id, f, 'colour').expect(201);
    const body = WorkspaceProject.parse(res.body);
    expect(body.references).toHaveLength(1);
    expect(body.references[0]).toMatchObject({ file_id: f, role: 'colour', status: 'analysing' });
    const refId = body.references[0]!.id;
    const patched = WorkspaceProject.parse(
      (
        await api('patch', `/workspace/projects/${p.id}/references/${refId}`, ho.token)
          .send({ role: 'material' })
          .expect(200)
      ).body,
    );
    expect(patched.references[0]!.role).toBe('material');
    const runsBefore = (await refRuns(ho.userId)).length;
    await api('delete', `/workspace/projects/${p.id}/references/${refId}`, ho.token).expect(204);
    const [row] = await h.db.sql<
      { deleted_at: Date | null }[]
    >`SELECT deleted_at FROM files WHERE id = ${f}`;
    expect(row!.deleted_at).not.toBeNull();
    const after = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(after.references).toHaveLength(0);
    // A role change never starts a reading.
    expect((await refRuns(ho.userId)).length).toBe(runsBefore);
  });

  it('limit 3 (VALIDATION_FAILED reference_limit, 400 in the Tatva error table), duplicate, too small', async () => {
    const p = await newProject(ho);
    const f1 = await file(ho.userId);
    await add(ho.token, p.id, f1).expect(201);
    const dup = await add(ho.token, p.id, f1).expect(400);
    expect(JSON.stringify(code(dup.body).details)).toContain('duplicate');
    await add(ho.token, p.id, await file(ho.userId)).expect(201);
    await add(ho.token, p.id, await file(ho.userId)).expect(201);
    const fourth = await add(ho.token, p.id, await file(ho.userId)).expect(400);
    expect(code(fourth.body).code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(code(fourth.body).details)).toContain('reference_limit');
    const p2 = await newProject(ho);
    const small = await add(
      ho.token,
      p2.id,
      await file(ho.userId, 'ai_reference', { width: 600, height: 500 }),
    );
    expect(small.status).toBe(400);
    expect(JSON.stringify(code(small.body).details)).toContain('too_small');
  });

  it("another member's file or project answers 404 on every route", async () => {
    const mine = await newProject(ho);
    const theirs = await newProject(other);
    const theirFile = await file(other.userId);
    await add(ho.token, mine.id, theirFile).expect(404);
    await add(ho.token, theirs.id, await file(ho.userId)).expect(404);
    const theirRef = WorkspaceProject.parse(
      (await add(other.token, theirs.id, theirFile).expect(201)).body,
    ).references[0]!.id;
    await api('patch', `/workspace/projects/${theirs.id}/references/${theirRef}`, ho.token)
      .send({ role: 'colour' })
      .expect(404);
    await api('delete', `/workspace/projects/${theirs.id}/references/${theirRef}`, ho.token).expect(
      404,
    );
    await api('delete', `/workspace/projects/${mine.id}/references/${theirRef}`, ho.token).expect(
      404,
    );
  });

  it('a room photo is not a reference, and the flag off hides the routes (404)', async () => {
    const p = await newProject(ho);
    await add(ho.token, p.id, await file(ho.userId, 'ai_input')).expect(404);
    await setting('features.flags', { overrides: { ai_workspace_references: false } });
    await add(ho.token, p.id, await file(ho.userId)).expect(404);
    const off = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(off.references_state).toBe('off');
  });

  it('not set up: 503 before any write and the payload says not_set_up', async () => {
    const p = await newProject(ho);
    await setting('ai.capabilities', {
      room_analysis: true,
      room_redesign: true,
      reference_analysis: false,
    });
    const res = await add(ho.token, p.id, await file(ho.userId)).expect(503);
    expect(code(res.body).code).toBe('AI_DISABLED');
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workspace_references WHERE project_id = ${p.id}`;
    expect(n!.n).toBe(0);
    const got = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(got.references_state).toBe('not_set_up');
  });

  it('three quick adds start one reading run, and J-30 leaves all three ready (fake)', async () => {
    const p = await newProject(ho);
    const before = (await refRuns(ho.userId)).length;
    const files = [await file(ho.userId), await file(ho.userId), await file(ho.userId)];
    const results = await Promise.all(
      files.map((f, i) => add(ho.token, p.id, f, ['style', 'colour', 'material'][i])),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    const runs = (await refRuns(ho.userId)).slice(before);
    expect(runs).toHaveLength(1);
    // J-30 itself, run in-process (paths kept out of the API type program; the worker suite covers the rest).
    const runPath = '../../worker/src/ai/run';
    const helpersPath = '../../worker/test/ard-helpers';
    const { runAiJob } = (await import(/* @vite-ignore */ runPath)) as {
      runAiJob: (deps: unknown, runId: string) => Promise<unknown>;
    };
    const { MemoryStorage } = (await import(/* @vite-ignore */ helpersPath)) as {
      MemoryStorage: new () => { objects: Map<string, Buffer>; asStorage: () => unknown };
    };
    const storage = new MemoryStorage();
    const sharp = (await import('sharp')).default;
    const jpeg = await sharp({
      create: { width: 800, height: 600, channels: 3, background: '#d0c0a0' },
    })
      .jpeg()
      .toBuffer();
    for (const f of files) storage.objects.set(`files/${f}/display.jpg`, jpeg);
    await runAiJob(
      {
        sql: h.db.sql,
        storage: storage.asStorage(),
        registry: new AiRegistry([new FakeAdapter()]),
        log: { info: () => undefined, warn: () => undefined },
        sleep: () => Promise.resolve(),
        allowTestHooks: true,
      },
      runs[0]!.id,
    );
    const got = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(got.references.map((r) => r.status)).toEqual(['ready', 'ready', 'ready']);
    expect(got.references.every((r) => r.analysis !== null)).toBe(true);
  });

  it('a failed reading can be read again (retry); a ready one cannot (409)', async () => {
    const p = await newProject(ho);
    const body = WorkspaceProject.parse(
      (await add(ho.token, p.id, await file(ho.userId)).expect(201)).body,
    );
    const refId = body.references[0]!.id;
    await h.db
      .sql`UPDATE ai_runs SET status = 'failed' WHERE status IN ('queued', 'running', 'partial')`;
    await h.db.sql`UPDATE workspace_references SET analysis_status = 'failed' WHERE id = ${refId}`;
    const again = WorkspaceProject.parse(
      (
        await api('patch', `/workspace/projects/${p.id}/references/${refId}`, ho.token)
          .send({ retry: true })
          .expect(200)
      ).body,
    );
    expect(again.references[0]!.status).toBe('analysing');
    await h.db.sql`UPDATE workspace_references SET analysis_status = 'ready' WHERE id = ${refId}`;
    await api('patch', `/workspace/projects/${p.id}/references/${refId}`, ho.token)
      .send({ retry: true })
      .expect(409);
  });
});

describe('generation and the catalogue path (tasks 13, F)', () => {
  const ready = {
    palette: ['#c8a27a', '#8b5a2b'],
    materials: ['teak'],
    furniture: ['sofa'],
    lighting: [],
    style_words: ['warm'],
    style_match: null,
    composition: { view: 'wide', height: 'eye_level' },
    mood: [],
    contains_people: false,
    contains_text: false,
    contains_logo_or_brand: false,
    refusal: null,
    notes: [],
    flags: { injection_suspected: false },
  };

  it('a generation freezes ready references into the controls and sends them as member references', async () => {
    const p = await newProject(ho);
    const f = await file(ho.userId);
    await add(ho.token, p.id, f, 'colour').expect(201);
    await h.db
      .sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
    await h.db.sql`
      UPDATE workspace_references SET analysis_status = 'ready', analysis = ${JSON.stringify(ready)}::jsonb
       WHERE project_id = ${p.id}`;
    const res = await api('post', `/workspace/projects/${p.id}/generations`, ho.token)
      .send({ settings: {}, concepts: 1 })
      .expect(202);
    const run = WorkspaceRun.parse(res.body);
    expect(run.references_as_words).toBe(0);
    const [r] = await h.db.sql<{ params: Record<string, unknown>; prompt_version: string }[]>`
      SELECT params, prompt_version FROM ai_runs WHERE id = ${run.run_id}`;
    expect(r!.prompt_version).toBe('c4');
    expect(r!.params.compiler_version).toBe(4);
    expect(r!.params.member_references).toEqual([{ file_id: f, role: 'colour' }]);
    const refs = (r!.params.controls as { references: { file_id: string; as_image: boolean }[] })
      .references;
    expect(refs).toEqual([expect.objectContaining({ file_id: f, as_image: true, role: 'colour' })]);
  });

  it('a catalogue-style or foreign file is refused on the member path (the catalogue path is J-30 tested)', async () => {
    const p = await newProject(ho);
    const f = await file(ho.userId);
    const gateway = h.app.get(AiGatewayService);
    const actor = { kind: 'user', userId: ho.userId } as never;
    // Member path: a file that is not the member's `ai_reference` with a live row is NOT_FOUND.
    const output = await file(ho.userId, 'ai_output');
    await expect(
      gateway.createRun(actor, {
        capability: 'reference_analysis',
        inputFileIds: [],
        memberReferences: [{ file_id: output, role: 'style' }],
        memberReferencesProjectId: p.id,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      gateway.createRun(actor, {
        capability: 'reference_analysis',
        inputFileIds: [],
        memberReferences: [{ file_id: f, role: 'style' }],
        memberReferencesProjectId: p.id,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
