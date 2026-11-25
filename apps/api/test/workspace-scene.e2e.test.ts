import { createHash, randomUUID } from 'node:crypto';
import { FAKE_OUTPUTS, FAKE_ROOM_V3 } from '@tatva/ai';
import {
  ApproximateSceneResult,
  DesignProjectV2,
  ErrorEnvelope,
  RoomPhotoSet,
  WorkspaceProject,
  deriveRoomFindings,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 11 (prompt 11 test I.3): `POST /workspace/projects/:id/scene`, "Make an approximate room".
 * Files are rows as J-12 leaves them, so nothing writes to object storage (local SeaweedFS hangs);
 * the reading is written as J-30 writes a p3 reading on the fake adapter. No AI call is made.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let aiNotice: string;

const server = () => h.app.getHttpServer();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post', path: string, token: string) => {
  const agent = request(server());
  const req = method === 'get' ? agent.get(`/api/v1${path}`) : agent.post(`/api/v1${path}`);
  return req.set(bearer(token)).set('Idempotency-Key', randomUUID());
};

async function photo(owner: string): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_input', 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb,
            ${JSON.stringify({ display: { w: 2000, h: 1500 } })}::jsonb,
            'clean', 'pending', true, now(), 'user_upload')`;
  await h.db.sql`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, output, consent_version, data_left_india, finished_at)
    VALUES (${owner}, 'room_analysis', 'done', 'fake', 'fake-vision-1', 'local', 'p3',
            ${createHash('sha256').update(`intake:${id}`).digest('hex')}, ${`{${id}}`}::uuid[],
            '{"stage":"intake"}'::jsonb, '{"refusal":null,"warnings":[]}'::jsonb, 'ai-processing-0', false, now())`;
  return id;
}

/** A workspace project with its photo as version 1; `read` adds a done p3 reading (FAKE_ROOM_V3). */
async function project(m: { token: string; userId: string }, read = true) {
  const file = await photo(m.userId);
  const set = RoomPhotoSet.parse(
    (
      await api('post', '/rooms/photo-sets', m.token)
        .send({ file_ids: [file] })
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
    VALUES (${p.id}, ${m.userId}, 1, 'original', ${file}, ${file}, false) RETURNING id`;
  await h.db
    .sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p.id}`;
  if (read) {
    const r = await api('post', `/workspace/projects/${p.id}/reading`, m.token)
      .send({ accept_warnings: true })
      .expect(202);
    const runId = r.body.run_id as string;
    await h.db.sql`
      UPDATE ai_runs SET status = 'done', output = ${JSON.stringify(FAKE_OUTPUTS.room_analysis)}::jsonb,
             finished_at = now(), progress = '{"stage":"storing"}'::jsonb
       WHERE id = ${runId}`;
    await h.db.sql`
      INSERT INTO room_findings (run_id, details, provenance, analysis, analysis_version)
      VALUES (${runId}, ${JSON.stringify(deriveRoomFindings(FAKE_ROOM_V3))}::jsonb,
              ${JSON.stringify({ source: 'photos', photo_count: 1, calibrated: false, measurements: 'none' })}::jsonb,
              ${JSON.stringify(FAKE_ROOM_V3)}::jsonb, 3)`;
  }
  return { id: p.id, versionId: v!.id };
}

// FAKE_ROOM_V3: a living room, windows on the left wall, a door on the right, sofa, coffee table, TV unit.
const body = (versionId: string, over: Record<string, unknown> = {}) => ({
  source_version_id: versionId,
  room_type: 'living',
  name: 'Living room from photo',
  dimensions: { width_mm: 4200, depth_mm: 5500, ceiling_height_mm: 2900 },
  entered_unit: 'm',
  camera_wall: 'north',
  openings: [
    { analysis_ref: 'window-0', wall: 'west', include: true },
    { analysis_ref: 'window-1', wall: 'west', include: true },
    { analysis_ref: 'door-0', wall: 'east', include: true },
  ],
  furniture: [
    { analysis_ref: 'furniture-0', include: true },
    { analysis_ref: 'furniture-1', include: true },
    { analysis_ref: 'furniture-2', include: false },
  ],
  ...over,
});
const scene = (token: string, id: string, b: unknown) =>
  api('post', `/workspace/projects/${id}/scene`, token).send(b as object);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  const member = memberFactory(h, '98781');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other]) {
    await api('post', '/me/consents', m.token)
      .send({ action: 'given', consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }] })
      .expect((r) => expect(r.status).toBeLessThan(300));
  }
  const [r] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  await setting('ai.routes', {
    ...r!.value,
    room_analysis: { primary: 'fake', model_id: 'fake-vision-1', region: 'local' },
  });
  const [p] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  await setting('ai.providers', { ...p!.value, fake: { enabled: true } });
  await h.db.sql.begin(async (tx) => {
    await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_analysis' AND active`;
    await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_analysis' AND version = 'p3'`;
  });
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.flags', { overrides: {} });
  await setting('features.design_studio', { enabled: true });
  await setting('ai.capabilities', { room_analysis: true });
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('POST /workspace/projects/:id/scene', () => {
  it('creates a linked room designer project from the reading and typed sizes', async () => {
    const p = await project(ho);
    const res = await scene(ho.token, p.id, body(p.versionId)).expect(201);
    const out = ApproximateSceneResult.parse(res.body);
    expect(out).toMatchObject({ readiness: 'concept_only', labels: { approximate: true } });
    expect([...out.placed, ...out.not_placed].sort()).toEqual(['furniture-0', 'furniture-1']);

    const [link] = await h.db.sql<{ source_workspace_project_id: string; kind: string }[]>`
      SELECT source_workspace_project_id, kind FROM design_projects WHERE id = ${out.design_project_id}`;
    expect(link).toEqual({ source_workspace_project_id: p.id, kind: 'design' });

    const d = DesignProjectV2.parse(
      (
        await api('get', `/design/projects/${out.design_project_id}`, ho.token)
          .set('x-tatva-scene-versions', '2')
          .expect(200)
      ).body,
    );
    expect(d.version).toBe(1);
    expect(d.scene!.origin).toEqual({
      kind: 'from_photo',
      idea_id: null,
      strategy: 'approximate_from_photo',
    });
    expect(d.scene!.room.width).toMatchObject({
      value_mm: 4200,
      source: 'typed_by_user',
      state: 'estimated',
    });
    expect(d.scene!.room.openings.map((o) => [o.id, o.wall])).toEqual([
      ['window-0', 'west'],
      ['window-1', 'west'],
      ['door-0', 'east'],
    ]);
    expect(d.validation!.readiness).toBe('concept_only');
    expect(JSON.stringify(d.scene)).not.toMatch(/file_id|https?:/);

    const ws = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(ws.scene_state).toBe('on');
    expect(ws.scene_projects).toEqual([
      expect.objectContaining({ id: out.design_project_id, readiness: 'concept_only' }),
    ]);
    // The room designer list shows it too.
    const list = await api('get', '/design/projects', ho.token).expect(200);
    expect((list.body as { items: { id: string }[] }).items.map((i) => i.id)).toContain(
      out.design_project_id,
    );
  });

  it('on-site confirmation stores tape readings that are site verified', async () => {
    const p = await project(ho);
    const res = await scene(ho.token, p.id, body(p.versionId, { on_site_confirmed: true })).expect(
      201,
    );
    const d = DesignProjectV2.parse(
      (
        await api('get', `/design/projects/${res.body.design_project_id}`, ho.token)
          .set('x-tatva-scene-versions', '2')
          .expect(200)
      ).body,
    );
    expect(d.scene!.room.width).toMatchObject({
      source: 'tape',
      state: 'site_verified',
      on_site_confirmed: true,
    });
    // Opening sizes are still typical guesses, so the room stays a concept.
    expect(d.validation!.readiness).toBe('concept_only');
  });

  it('takes a null version: the project photo before any version exists', async () => {
    const p = await project(ho);
    const res = await scene(ho.token, p.id, body(p.versionId, { source_version_id: null })).expect(
      201,
    );
    expect(ApproximateSceneResult.parse(res.body).labels.approximate).toBe(true);
  });

  it('is 404 for another member, a foreign version, and a missing project', async () => {
    const p = await project(ho);
    const q = await project(other);
    expect(err((await scene(other.token, p.id, body(p.versionId)).expect(404)).body).code).toBe(
      'NOT_FOUND',
    );
    await scene(ho.token, p.id, body(q.versionId)).expect(404);
    await scene(ho.token, randomUUID(), body(p.versionId)).expect(404);
  });

  it('is 404 while ai_workspace_scene or design_canvas is off, and the payload hides it', async () => {
    const p = await project(ho);
    await setting('features.flags', { overrides: { ai_workspace_scene: false } });
    await scene(ho.token, p.id, body(p.versionId)).expect(404);
    const ws = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(ws.scene_state).toBe('off');
    expect(ws.scene_projects).toEqual([]);
    await setting('features.flags', { overrides: {} });
    await setting('features.design_studio', { enabled: false });
    await scene(ho.token, p.id, body(p.versionId)).expect(404);
  });

  it('is 422 analysis_required without a done reading', async () => {
    const p = await project(ho, false);
    const res = await scene(ho.token, p.id, body(p.versionId)).expect(422);
    expect(err(res.body)).toMatchObject({
      code: 'WORKSPACE_SCENE_INVALID',
      details: { reason: 'analysis_required' },
    });
  });

  it('is 422 dimensions_required or dimensions_out_of_range for sizes', async () => {
    const p = await project(ho);
    const { dimensions: _d, ...noDims } = body(p.versionId);
    expect(err((await scene(ho.token, p.id, noDims).expect(422)).body).details).toMatchObject({
      reason: 'dimensions_required',
    });
    const half = body(p.versionId, { dimensions: { width_mm: 4200, depth_mm: 5500 } });
    expect(err((await scene(ho.token, p.id, half).expect(422)).body).details).toMatchObject({
      reason: 'dimensions_required',
    });
    const big = body(p.versionId, {
      dimensions: { width_mm: 42000, depth_mm: 5500, ceiling_height_mm: 2900 },
    });
    expect(err((await scene(ho.token, p.id, big).expect(422)).body).details).toMatchObject({
      reason: 'dimensions_out_of_range',
      field: 'width_mm',
    });
  });

  it('is 422 wall_assignment_invalid when openings cannot share a wall', async () => {
    const p = await project(ho);
    const res = await scene(
      ho.token,
      p.id,
      body(p.versionId, {
        dimensions: { width_mm: 1500, depth_mm: 1500, ceiling_height_mm: 2900 },
        openings: [
          { analysis_ref: 'window-0', wall: 'north', include: true },
          { analysis_ref: 'window-1', wall: 'north', include: true },
        ],
        furniture: [],
      }),
    ).expect(422);
    expect(err(res.body).details).toMatchObject({ reason: 'wall_assignment_invalid' });
  });

  it('is 400 for a malformed body after the size checks', async () => {
    const p = await project(ho);
    await scene(ho.token, p.id, body(p.versionId, { camera_wall: 'up' })).expect(400);
  });

  it('leaves the room designer project when the workspace project is deleted', async () => {
    const p = await project(ho);
    const res = await scene(ho.token, p.id, body(p.versionId)).expect(201);
    await request(server()).delete(`/api/v1/workspace/projects/${p.id}`).set(bearer(ho.token));
    await api('get', `/design/projects/${res.body.design_project_id}`, ho.token).expect(200);
  });
});
