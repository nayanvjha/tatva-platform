import { createHash, randomUUID } from 'node:crypto';
import { ErrorEnvelope, RoomPhotoSet, StartEditResponse, WorkspaceProject } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 09 (prompt 09 test I.5): the region edit and segment routes. Files are rows as J-12 leaves
 * them, so nothing here writes to object storage (local SeaweedFS hangs); runs stay queued (the
 * worker paths are covered by apps/worker/test/ard-edits.test.ts).
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let noConsent: { token: string; userId: string };
let routes: Record<string, Record<string, unknown>>;
let providers: Record<string, Record<string, unknown>>;
let aiNotice: string;

const server = () => h.app.getHttpServer();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
const rule = (body: unknown) =>
  ((err(body).details as { issues?: { rule: string }[] }).issues ?? [])[0]?.rule;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};
const nonce = () => randomUUID().replace(/-/g, '');

async function file(
  owner: string,
  purpose = 'ai_input',
  size = { width: 1200, height: 900 },
  mime = 'image/jpeg',
) {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, ${mime}, 2048, ${size.width}, ${size.height},
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb,
            ${JSON.stringify({ display: { w: size.width, h: size.height } })}::jsonb,
            'clean', 'pending', true, now(), 'user_upload')`;
  return id;
}

/** A workspace project with its photo as version 1 (current). */
async function project(m: { token: string; userId: string }) {
  const photo = await file(m.userId);
  const set = RoomPhotoSet.parse(
    (
      await api('post', '/rooms/photo-sets', m.token)
        .send({ file_ids: [photo] })
        .expect(201)
    ).body,
  );
  const p = WorkspaceProject.parse(
    (
      await api('post', '/workspace/projects', m.token)
        .send({ source_photo_set_id: set.id })
        .expect(201)
    ).body,
  );
  const [v] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p.id}, ${m.userId}, 1, 'original', ${photo}, ${photo}, false) RETURNING id`;
  await h.db
    .sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p.id}`;
  return { id: p.id, versionId: v!.id };
}

const BOX = { kind: 'box', x: 0.2, y: 0.2, w: 0.4, h: 0.4, mode: 'paint' };
const editBody = (versionId: string, over: Record<string, unknown> = {}) => ({
  base_version_id: versionId,
  kind: 'colour',
  instruction: 'make the sofa deep olive',
  selection: BOX,
  nonce: nonce(),
  ...over,
});
const postEdit = (token: string, projectId: string, body: Record<string, unknown>) =>
  api('post', `/workspace/projects/${projectId}/edits`, token).send(body);

async function consent(token: string) {
  const res = await api('post', '/me/consents', token).send({
    action: 'given',
    consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }],
  });
  if (res.status >= 300) throw new Error(`consent ${res.status}`);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
  const member = memberFactory(h, '98772');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  noConsent = await member('Meera Iyer', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other]) await consent(m.token);
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    room_edit: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    room_segment: { primary: 'fake', model_id: 'fake-seg-1', region: 'local' },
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
    room_redesign: true,
    room_edit: true,
    room_segment: true,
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

describe('POST /workspace/projects/:id/edits', () => {
  it('lets the owner edit: 202, a queued edit in the payload, the run on room_edit with the base', async () => {
    const p = await project(ho);
    const res = await postEdit(ho.token, p.id, editBody(p.versionId)).expect(202);
    const { edit_id, run_id } = StartEditResponse.parse(res.body);
    const [run] = await h.db.sql<
      { capability: string; base_version_id: string; params: Record<string, unknown> }[]
    >`
      SELECT capability::text AS capability, base_version_id, params FROM ai_runs WHERE id = ${run_id}`;
    expect(run).toMatchObject({ capability: 'room_edit', base_version_id: p.versionId });
    expect(run!.params).toMatchObject({ edit_id, scope: 'local', kind: 'colour', feather_px: 8 });
    const payload = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(payload.edits_state).toBe('on');
    expect(payload.edits[0]).toMatchObject({
      id: edit_id,
      status: 'queued',
      stage: 'queued',
      scope: 'local',
    });
    expect(payload.limits.edit_feather_px).toBe(8);
    expect(payload.segments.state).toBe('none');
  });

  it('answers 404 to another member for the project, a version and a segment run (IDOR)', async () => {
    const mine = await project(ho);
    const theirs = await project(other);
    expect(
      err((await postEdit(other.token, mine.id, editBody(mine.versionId)).expect(404)).body).code,
    ).toBe('NOT_FOUND');
    await postEdit(other.token, theirs.id, editBody(mine.versionId)).expect(404);
    const seg = await api('post', `/workspace/projects/${mine.id}/segments`, ho.token)
      .send({ version_id: mine.versionId, labels: ['sofa'] })
      .expect(202);
    await h.db
      .sql`UPDATE ai_runs SET status = 'done', output = ${JSON.stringify({ segments: [] })}::jsonb WHERE id = ${seg.body.run_id}`;
    await postEdit(
      other.token,
      theirs.id,
      editBody(theirs.versionId, {
        selection: { kind: 'segment', segment_run_id: seg.body.run_id, label: null },
      }),
    ).expect(404);
  });

  it('is 404 while the flag is off', async () => {
    const p = await project(ho);
    await setting('features.flags', { overrides: { ai_workspace_edits: false } });
    await postEdit(ho.token, p.id, editBody(p.versionId)).expect(404);
    const payload = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(payload.edits_state).toBe('off');
  });

  it('answers 503 not_set_up without an adapter, and the payload says not_set_up', async () => {
    const p = await project(ho);
    const { room_edit: _e, ...rest } = routes;
    await setting('ai.routes', rest);
    const res = await postEdit(ho.token, p.id, editBody(p.versionId)).expect(503);
    expect(err(res.body).code).toBe('AI_DISABLED');
    const payload = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(payload.edits_state).toBe('not_set_up');
  });

  it('LIVE-02: a primary without a key falls back to a set-up fallback (not not_set_up)', async () => {
    const p = await project(ho);
    await setting('ai.routes', {
      ...routes,
      room_edit: {
        primary: 'openai-image',
        fallback: 'fake',
        model_id: 'gpt-image-2',
        fallback_model_id: 'fake-image-1',
        region: 'local',
      },
    });
    const payload = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(payload.edits_state).toBe('on');
    const res = await postEdit(ho.token, p.id, editBody(p.versionId)).expect(202);
    const [run] = await h.db.sql<{ provider: string; model_id: string }[]>`
      SELECT provider, model_id FROM ai_runs WHERE id = ${res.body.run_id as string}`;
    expect(run).toEqual({ provider: 'fake', model_id: 'fake-image-1' });
  });

  it('answers 403 without consent', async () => {
    const p = await project(noConsent);
    expect(
      err((await postEdit(noConsent.token, p.id, editBody(p.versionId)).expect(403)).body).code,
    ).toBe('AI_CONSENT_REQUIRED');
  });

  it('answers 429 with reset_at when the uses are gone, and writes no edit', async () => {
    const p = await project(ho);
    await setting('ai.limits', { room_edit: { count: 0, period_days: 7, warn_at: 0 } });
    const res = await postEdit(ho.token, p.id, editBody(p.versionId)).expect(429);
    expect(err(res.body).code).toBe('AI_LIMIT_REACHED');
    expect(typeof (err(res.body).details as { reset_at?: unknown }).reset_at).toBe('string');
    const rows = await h.db.sql`SELECT id FROM workspace_edits WHERE project_id = ${p.id}`;
    expect(rows).toHaveLength(0);
  });

  it('replays the same nonce and runs a new one', async () => {
    const p = await project(ho);
    const body = editBody(p.versionId);
    const a = await postEdit(ho.token, p.id, body).expect(202);
    const b = await postEdit(ho.token, p.id, body).expect(202);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    await h.db.sql`UPDATE ai_runs SET status = 'done' WHERE id = ${a.body.run_id}`;
    const c = await postEdit(ho.token, p.id, { ...body, nonce: nonce() }).expect(202);
    expect(c.body.run_id).not.toBe(a.body.run_id);
  });

  it('answers 409 while another edit of the member is running', async () => {
    const p = await project(ho);
    await postEdit(ho.token, p.id, editBody(p.versionId)).expect(202);
    const res = await postEdit(ho.token, p.id, editBody(p.versionId)).expect(409);
    expect(err(res.body).code).toBe('AI_RUN_IN_PROGRESS');
    const [refused] = await h.db.sql<{ status: string; failure_code: string }[]>`
      SELECT status, failure_code FROM workspace_edits WHERE project_id = ${p.id} ORDER BY created_at DESC LIMIT 1`;
    expect(refused).toMatchObject({ status: 'refused', failure_code: 'AI_RUN_IN_PROGRESS' });
  });

  it('refuses a missing selection, an empty mask, a full-frame Remove and a mask of the wrong size', async () => {
    const p = await project(ho);
    const missing = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { selection: undefined }),
    ).expect(400);
    expect(rule(missing.body)).toBe('selection_required');
    const empty = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { selection: { ...BOX, mode: 'erase' } }),
    ).expect(400);
    expect(rule(empty.body)).toBe('mask_empty');
    const full = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, {
        kind: 'remove',
        selection: { kind: 'box', x: 0, y: 0, w: 1, h: 1, mode: 'paint' },
      }),
    ).expect(400);
    expect(rule(full.body)).toBe('mask_too_large_for_local');
    const mask = await file(ho.userId, 'ai_mask', { width: 600, height: 450 }, 'image/png');
    const wrong = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { selection: undefined, mask_file_id: mask }),
    ).expect(400);
    expect(rule(wrong.body)).toBe('mask_size_mismatch');
    const both = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { mask_file_id: mask }),
    ).expect(400);
    expect(err(both.body).code).toBe('VALIDATION_FAILED');
    const right = await file(ho.userId, 'ai_mask', { width: 1200, height: 900 }, 'image/png');
    await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { selection: undefined, mask_file_id: right }),
    ).expect(202);
  });

  it('makes Lighting without a selection a whole edit, and a full-frame Colour whole too', async () => {
    const p = await project(ho);
    const a = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, {
        kind: 'lighting',
        instruction: 'warm evening light',
        selection: undefined,
      }),
    ).expect(202);
    const [e] = await h.db.sql<
      { scope: string }[]
    >`SELECT scope FROM workspace_edits WHERE id = ${a.body.edit_id}`;
    expect(e!.scope).toBe('whole');
    await h.db.sql`UPDATE ai_runs SET status = 'done' WHERE id = ${a.body.run_id}`;
    const b = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { selection: { kind: 'box', x: 0, y: 0, w: 1, h: 1, mode: 'paint' } }),
    ).expect(202);
    const [f] = await h.db.sql<
      { scope: string }[]
    >`SELECT scope FROM workspace_edits WHERE id = ${b.body.edit_id}`;
    expect(f!.scope).toBe('whole');
  });

  it('uses a segment the words name when nothing is selected', async () => {
    const p = await project(ho);
    const seg = await api('post', `/workspace/projects/${p.id}/segments`, ho.token)
      .send({ version_id: p.versionId, labels: ['sofa'] })
      .expect(202);
    const grid = { cols: 96, rows: 72, runs: [96 * 30, 96 * 10, 96 * 32] };
    await h.db.sql`UPDATE ai_runs SET status = 'done', output = ${JSON.stringify({
      segments: [
        {
          label: 'sofa',
          file_id: randomUUID(),
          score: 0.9,
          bounds: { x0: 0, y0: 0.4, x1: 1, y1: 0.55 },
          hit_grid: grid,
        },
      ],
    })}::jsonb WHERE id = ${seg.body.run_id}`;
    const res = await postEdit(
      ho.token,
      p.id,
      editBody(p.versionId, { selection: undefined, instruction: 'make the sofa olive' }),
    ).expect(202);
    const [e] = await h.db.sql<{ scope: string; selection: { kind: string; label: string } }[]>`
      SELECT scope, selection FROM workspace_edits WHERE id = ${res.body.edit_id}`;
    expect(e).toMatchObject({ scope: 'local', selection: { kind: 'segment', label: 'sofa' } });
    const payload = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(payload.segments).toMatchObject({ state: 'ready', run_id: seg.body.run_id });
    expect(payload.segments.items[0]!.label).toBe('sofa');
  });
});

describe('POST /workspace/projects/:id/segments', () => {
  it('starts once per version and labels, and is 404 while tap-to-select is off', async () => {
    const p = await project(ho);
    const a = await api('post', `/workspace/projects/${p.id}/segments`, ho.token)
      .send({ version_id: p.versionId })
      .expect(202);
    const [run] = await h.db.sql<
      { params: { labels: string[] } }[]
    >`SELECT params FROM ai_runs WHERE id = ${a.body.run_id}`;
    expect(run!.params.labels).toEqual(expect.arrayContaining(['wall', 'floor', 'ceiling']));
    const b = await api('post', `/workspace/projects/${p.id}/segments`, ho.token)
      .send({ version_id: p.versionId })
      .expect(202);
    expect(b.body.run_id).toBe(a.body.run_id);
    expect(b.headers['idempotent-replayed']).toBe('true');
    const payload = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(payload.segments.state).toBe('loading');
    await setting('features.flags', { overrides: { ai_workspace_segmentation: false } });
    await api('post', `/workspace/projects/${p.id}/segments`, ho.token)
      .send({ version_id: p.versionId })
      .expect(404);
  });
});

describe('ai_mask uploads', () => {
  const create = (token: string, mime = 'image/png', size = 1000) =>
    api('post', '/files', token).send({
      purpose: 'ai_mask',
      mime,
      size_bytes: size,
      sha256: 'a'.repeat(64),
    });
  it('takes PNG only, at most 2 MiB, only while edits are on', async () => {
    expect(err((await create(ho.token, 'image/jpeg')).body).code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(err((await create(ho.token, 'image/png', 3 * 1024 * 1024)).body).code).toBe(
      'FILE_TOO_LARGE',
    );
    await setting('features.flags', { overrides: { ai_workspace_edits: false } });
    expect(err((await create(ho.token).expect(403)).body).code).toBe('FILE_PURPOSE_NOT_ALLOWED');
  });
});
