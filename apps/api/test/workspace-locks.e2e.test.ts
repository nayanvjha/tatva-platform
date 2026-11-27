import { createHash, randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  RoomPhotoSet,
  WorkspaceLocks,
  WorkspaceProject,
  WorkspaceRun,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * T2 lock elements: `GET` and `PUT /workspace/projects/:id/locks` and
 * `POST /workspace/projects/:id/locks/generations`. Harness as in `workspace-generate.e2e.test.ts`:
 * photos are file rows (no object storage) and versions are written as J-30 leaves them.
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
const api = (
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  path: string,
  token: string,
  key?: string,
) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`)
    .set(bearer(token))
    .set('Idempotency-Key', key ?? randomUUID());
};

/** A photo as J-12 leaves it: `ai_input`, clean, a distinct sha256. */
async function photo(
  owner: string,
  purpose: 'ai_input' | 'ai_output' = 'ai_input',
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function room(
  token: string,
  owner: string,
  n = 2,
): Promise<{ setId: string; files: string[] }> {
  const files: string[] = [];
  for (let i = 0; i < n; i++) files.push(await photo(owner));
  const set = RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', token).send({ file_ids: files }).expect(201)).body,
  );
  return { setId: set.id, files };
}

async function newProject(
  m: { token: string; userId: string },
  extra: Record<string, unknown> = {},
): Promise<WorkspaceProject> {
  const { setId } = await room(m.token, m.userId);
  const res = await api('post', '/workspace/projects', m.token)
    .send({ source_photo_set_id: setId, ...extra })
    .expect(201);
  return WorkspaceProject.parse(res.body);
}

/** AI processing consent (memberFactory records the general notices only). */
async function aiConsent(token: string, action: 'given' | 'withdrawn' = 'given') {
  const res = await api('post', '/me/consents', token).send({
    action,
    consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }],
  });
  if (res.status >= 300)
    throw new Error(`consent ${action} ${res.status}: ${JSON.stringify(res.body)}`);
}

const generate = (token: string, projectId: string, body: Record<string, unknown>) =>
  api('post', `/workspace/projects/${projectId}/generations`, token).send(body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const member = memberFactory(h, '98941');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  // The AI notice is current only while the AI area is on.
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other]) await aiConsent(m.token);
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_spec: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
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

/** A generated version of the project (as J-30 writes it), with its file. */
async function generatedVersion(owner: string, projectId: string): Promise<string> {
  const fileId = await photo(owner, 'ai_output');
  const [v] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    SELECT ${projectId}, ${owner}, COALESCE(max(number), 0) + 1, 'ai_redesign', ${fileId}, ${fileId}, true
      FROM redesign_versions WHERE project_id = ${projectId}
    RETURNING id`;
  return v!.id;
}

const getLocks = (token: string, id: string) =>
  api('get', `/workspace/projects/${id}/locks`, token);
const putLocks = (token: string, id: string, locks: unknown) =>
  api('put', `/workspace/projects/${id}/locks`, token).send({ locks });
const lockGenerate = (token: string, id: string, body: Record<string, unknown>) =>
  api('post', `/workspace/projects/${id}/locks/generations`, token).send(body);

async function withPrompt<T>(version: string, fn: () => Promise<T>): Promise<T> {
  const was = await h.db.sql<{ version: string }[]>`
    SELECT version FROM ai_prompts WHERE capability = 'room_redesign' AND active`;
  await h.db.sql.begin(async (tx) => {
    await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_redesign' AND active`;
    await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_redesign' AND version = ${version}`;
  });
  try {
    return await fn();
  } finally {
    await h.db.sql`UPDATE ai_prompts SET active = false WHERE capability = 'room_redesign'`;
    if (was[0])
      await h.db.sql`UPDATE ai_prompts SET active = true
                      WHERE capability = 'room_redesign' AND version = ${was[0].version}`;
  }
}

const params = async (runId: string) => {
  const [r] = await h.db.sql<
    { prompt_version: string; params: unknown; input_file_ids: string[] }[]
  >`
    SELECT prompt_version, params, input_file_ids FROM ai_runs WHERE id = ${runId}`;
  const p = typeof r!.params === 'string' ? JSON.parse(r!.params) : r!.params;
  return {
    prompt: r!.prompt_version,
    params: p as Record<string, unknown>,
    inputs: r!.input_file_ids,
  };
};

describe('T2 lock elements: the lock list', () => {
  it('seed 091 stores room_redesign c12 inactive', async () => {
    const rows = await h.db.sql<{ active: boolean }[]>`
      SELECT active FROM ai_prompts WHERE capability = 'room_redesign' AND version = 'c12'`;
    expect(rows).toEqual([{ active: false }]);
  });

  it('empty at first; PUT stores, cleans and de-duplicates; GET reads it back; [] clears', async () => {
    const p = await newProject(ho);
    const empty = WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body);
    expect(empty).toEqual({
      source_version_id: null,
      locks: [],
      regenerate_available: false,
      updated_at: null,
    });
    const v = await generatedVersion(ho.userId, p.id);
    const put = WorkspaceLocks.parse(
      (
        await putLocks(ho.token, p.id, [
          { element: 'sofa', source_version_id: v },
          { element: ' Sofa ', source_version_id: v },
          { element: 'The  Brass Mirror', source_version_id: v },
          { element: 'walls', source_version_id: v },
        ]).expect(200)
      ).body,
    );
    expect(put.source_version_id).toBe(v);
    expect(put.locks.map((l) => l.element)).toEqual(['sofa', 'the brass mirror', 'walls']);
    expect(put.updated_at).not.toBeNull();
    expect(WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body)).toEqual(put);
    const cleared = WorkspaceLocks.parse((await putLocks(ho.token, p.id, []).expect(200)).body);
    expect(cleared.locks).toEqual([]);
    expect(cleared.source_version_id).toBeNull();
  });

  it('400 for bad words, too many locks, two versions, the original photo; 404 for another project', async () => {
    const p = await newProject(ho);
    const v = await generatedVersion(ho.userId, p.id);
    const w = await generatedVersion(ho.userId, p.id);
    const bad = async (locks: unknown, rule?: string) => {
      const res = await putLocks(ho.token, p.id, locks).expect(400);
      expect(code(res.body).code).toBe('VALIDATION_FAILED');
      if (rule) expect(JSON.stringify(res.body)).toContain(rule);
    };
    await bad([{ element: 'sofa <b>', source_version_id: v }]);
    await bad([{ element: 'x'.repeat(41), source_version_id: v }]);
    await bad([{ element: 'sofa', source_version_id: 'nope' }]);
    await bad(
      Array.from({ length: 9 }, (_, i) => ({ element: `thing ${i}`, source_version_id: v })),
    );
    await bad('sofa');
    await bad(
      [
        { element: 'sofa', source_version_id: v },
        { element: 'rug', source_version_id: w },
      ],
      'one_source_version',
    );
    const origFile = await photo(ho.userId);
    const [orig] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
      SELECT ${p.id}, ${ho.userId}, COALESCE(max(number), 0) + 1, 'original', ${origFile}, ${origFile}, false
        FROM redesign_versions WHERE project_id = ${p.id}
      RETURNING id`;
    await bad([{ element: 'sofa', source_version_id: orig!.id }], 'not_generated');
    // A held picture cannot be a base either.
    const held = await generatedVersion(ho.userId, p.id);
    await h.db.sql`
      UPDATE files SET moderation_status = 'flagged'
       WHERE id = (SELECT file_id FROM redesign_versions WHERE id = ${held})`;
    await bad([{ element: 'sofa', source_version_id: held }], 'not_generated');
    const q = await newProject(ho);
    const elsewhere = await generatedVersion(ho.userId, q.id);
    await putLocks(ho.token, p.id, [{ element: 'sofa', source_version_id: elsewhere }]).expect(404);
    // Nothing was stored by the refusals.
    expect(WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body).locks).toEqual(
      [],
    );
  });

  it('owner only: 404 for another member on all three routes, nothing changed', async () => {
    const p = await newProject(ho);
    const v = await generatedVersion(ho.userId, p.id);
    await putLocks(ho.token, p.id, [{ element: 'sofa', source_version_id: v }]).expect(200);
    for (const res of [
      await getLocks(other.token, p.id),
      await putLocks(other.token, p.id, []),
      await lockGenerate(other.token, p.id, { settings: {}, concepts: 1 }),
    ]) {
      expect(res.status).toBe(404);
      expect(code(res.body).code).toBe('NOT_FOUND');
    }
    expect(
      WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body).locks,
    ).toHaveLength(1);
    await getLocks(ho.token, randomUUID()).expect(404);
  });

  it('the project payload is unchanged by locks, and locks survive a draft save and a generation', async () => {
    const p = await newProject(ho);
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { prompt: 'Warm', preservation: 'strict' } })
      .expect(200);
    const v = await generatedVersion(ho.userId, p.id);
    const before = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    await putLocks(ho.token, p.id, [{ element: 'flooring', source_version_id: v }]).expect(200);
    const after = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(after.settings).toEqual(before.settings);
    expect(JSON.stringify(after)).not.toContain('element_locks');
    // A whole-draft replace (PATCH) and a plain generation keep the locks.
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { prompt: 'Cooler', preservation: 'flexible' } })
      .expect(200);
    const run = WorkspaceRun.parse(
      (
        await generate(ho.token, p.id, {
          settings: { preservation: 'strict' },
          concepts: 1,
        }).expect(202)
      ).body,
    );
    await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${run.run_id}`;
    const kept = WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body);
    expect(kept.locks).toEqual([{ element: 'flooring', source_version_id: v }]);
    // A plain generation carries no locks and uses the room photo.
    const plain = await params(run.run_id);
    expect(plain.params.locks).toBeUndefined();
    expect(plain.params.base_version_id).toBeUndefined();
  });
});

describe('T2 lock elements: a copied project', () => {
  it('a duplicate into a new project starts with no locks; the old project keeps its own', async () => {
    const p = await newProject(ho);
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { prompt: 'Warm', preservation: 'strict' } })
      .expect(200);
    const v = await generatedVersion(ho.userId, p.id);
    await putLocks(ho.token, p.id, [{ element: 'sofa', source_version_id: v }]).expect(200);
    const copy = await api('post', `/rooms/versions/${v}/duplicate`, ho.token).send({}).expect(201);
    const copyId = (copy.body as { project_id: string }).project_id;
    expect(copyId).not.toBe(p.id);
    const locks = WorkspaceLocks.parse((await getLocks(ho.token, copyId).expect(200)).body);
    expect(locks.locks).toEqual([]);
    const [row] = await h.db.sql<{ s: Record<string, unknown> }[]>`
      SELECT workspace_settings AS s FROM design_projects WHERE id = ${copyId}`;
    expect(Object.keys(row!.s)).not.toContain('element_locks');
    expect(row!.s.prompt).toBe('Warm');
    expect(
      WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body).locks,
    ).toHaveLength(1);
  });
});

describe('T2 lock elements: regenerate keeping the locks', () => {
  it('400 no_locks with none stored; 503 while c12 is not the active prompt', async () => {
    const p = await newProject(ho);
    const body = { settings: { preservation: 'strict' }, concepts: 1 };
    const none = await lockGenerate(ho.token, p.id, body).expect(400);
    expect(JSON.stringify(none.body)).toContain('no_locks');
    const v = await generatedVersion(ho.userId, p.id);
    await putLocks(ho.token, p.id, [{ element: 'sofa', source_version_id: v }]).expect(200);
    await withPrompt('c11', async () => {
      const res = await lockGenerate(ho.token, p.id, body).expect(503);
      expect(code(res.body).code).toBe('AI_DISABLED');
      expect(
        WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body)
          .regenerate_available,
      ).toBe(false);
    });
    const runs = await h.db.sql`SELECT 1 FROM ai_runs WHERE params->>'project_id' = ${p.id}`;
    expect(runs).toHaveLength(0);
  });

  it('with c12 active: 202, the locked version is the only picture, locks and compiler 12 in the params', async () => {
    const p = await newProject(ho);
    const v = await generatedVersion(ho.userId, p.id);
    const [vf] = await h.db.sql<
      { file_id: string }[]
    >`SELECT file_id FROM redesign_versions WHERE id = ${v}`;
    await putLocks(ho.token, p.id, [
      { element: 'sofa', source_version_id: v },
      { element: 'walls', source_version_id: v },
    ]).expect(200);
    await withPrompt('c12', async () => {
      expect(
        WorkspaceLocks.parse((await getLocks(ho.token, p.id).expect(200)).body)
          .regenerate_available,
      ).toBe(true);
      const body = { settings: { preservation: 'strict' }, concepts: 2 };
      const versionsBefore = await h.db
        .sql`SELECT id FROM redesign_versions WHERE project_id = ${p.id}`;
      const run = WorkspaceRun.parse((await lockGenerate(ho.token, p.id, body).expect(202)).body);
      const r = await params(run.run_id);
      expect(r.prompt).toBe('c12');
      expect(r.params.compiler_version).toBe(12);
      expect(r.params.locks).toEqual(['sofa', 'walls']);
      expect(r.params.base_version_id).toBe(v);
      expect(r.inputs).toEqual([vf!.file_id]);
      // The base picture is already a version: no second "original" is added.
      const versionsAfter = await h.db
        .sql`SELECT id FROM redesign_versions WHERE project_id = ${p.id}`;
      expect(versionsAfter).toHaveLength(versionsBefore.length);
      // The same press again replays; a plain generation is a different request.
      const again = await lockGenerate(ho.token, p.id, body).expect(202);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(WorkspaceRun.parse(again.body).run_id).toBe(run.run_id);
      await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${run.run_id}`;
      const plain = WorkspaceRun.parse((await generate(ho.token, p.id, body).expect(202)).body);
      expect(plain.run_id).not.toBe(run.run_id);
      const pr = await params(plain.run_id);
      expect(pr.params.compiler_version).toBe(12);
      expect(pr.params.locks).toBeUndefined();
      expect(pr.inputs).not.toContain(vf!.file_id);
      await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${plain.run_id}`;
    });
  });
});
