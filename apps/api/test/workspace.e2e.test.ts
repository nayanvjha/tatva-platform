import { createHash, randomUUID } from 'node:crypto';
import type { AiRegistry } from '@tatva/ai';
import {
  ErrorEnvelope,
  RoomPhotoSet,
  RoomRedesign,
  WorkspaceProject,
  WorkspaceProjectList,
  WorkspaceRoomTypeList,
  WorkspaceRun,
  WorkspaceStyleList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { AI_REGISTRY } from '../src/modules/ai/registry.token';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 03C: the AI Redesign workspace API. Photos are file rows written as J-12 leaves them (clean
 * `ai_input`), so no test here writes to object storage (local SeaweedFS hangs). J-30 is stood in
 * for by writing `ai_run_outputs` and the run status as the worker does; the worker's own finish
 * (use returned, reservation released) is tested in `apps/worker/test/ard-use-return.test.ts`.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string };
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
  method: 'get' | 'post' | 'patch' | 'delete',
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

/** The worker's result: `n` stored concepts and the run done (as J-30 leaves it). */
async function finish(owner: string, runId: string, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const fileId = await photo(owner, 'ai_output');
    const [o] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${runId}, ${i}, ${fileId})
      RETURNING id`;
    ids.push(o!.id);
  }
  await h.db.sql`
    UPDATE ai_runs SET status = 'done', images_out = ${n}, finished_at = now(), reserved_paise = 0,
           progress = '{"stage":"storing"}'::jsonb
     WHERE id = ${runId}`;
  return ids;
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

const count = async (table: 'ai_runs' | 'workspace_specs', userId: string) => {
  const rows =
    table === 'ai_runs'
      ? await h.db.sql<
          { n: number }[]
        >`SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${userId}`
      : await h.db.sql<
          { n: number }[]
        >`SELECT count(*)::int AS n FROM workspace_specs WHERE user_id = ${userId}`;
  return rows[0]!.n;
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  const member = memberFactory(h, '98712');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  pro = await member('Sana Kapoor', 'professional');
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

describe('flag and access', () => {
  it('answers 404 on every route while ai_workspace is off', async () => {
    const p = await newProject(ho);
    await setting('features.flags', { overrides: { ai_workspace: false } });
    const id = p.id;
    const out = randomUUID();
    const calls = [
      api('get', '/workspace/projects', ho.token),
      api('post', '/workspace/projects', ho.token).send({ source_photo_set_id: randomUUID() }),
      api('get', `/workspace/projects/${id}`, ho.token),
      api('patch', `/workspace/projects/${id}`, ho.token).send({ title: 'Off' }),
      api('delete', `/workspace/projects/${id}`, ho.token),
      generate(ho.token, id, { settings: {}, concepts: 1 }),
      api('post', `/workspace/projects/${id}/versions/${out}/keep`, ho.token),
      request(server()).get('/api/v1/workspace/styles'),
      request(server()).get('/api/v1/workspace/room-types'),
    ];
    for (const [i, call] of calls.entries()) {
      const res = await call;
      expect(res.status, `call ${i}`).toBe(404);
    }
  });

  it('refuses a professional (403) and answers 404 for another member on every id', async () => {
    expect((await api('get', '/workspace/projects', pro.token)).status).toBe(403);
    const p = await newProject(ho);
    const run = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { settings: {}, concepts: 1 }).expect(202)).body,
    );
    const [outputId] = await finish(ho.userId, run.run_id, 1);
    const id = p.id;
    for (const res of [
      await api('get', `/workspace/projects/${id}`, other.token),
      await api('patch', `/workspace/projects/${id}`, other.token).send({ title: 'Mine' }),
      await api('delete', `/workspace/projects/${id}`, other.token),
      await generate(other.token, id, { settings: {}, concepts: 1 }),
      await api('post', `/workspace/projects/${id}/versions/${outputId}/keep`, other.token),
    ]) {
      expect(res.status).toBe(404);
      expect(code(res.body).code).toBe('NOT_FOUND');
    }
    // Another member's own project cannot keep this project's concept either.
    const theirs = await newProject(other);
    await api(
      'post',
      `/workspace/projects/${theirs.id}/versions/${outputId}/keep`,
      other.token,
    ).expect(404);
    await api('get', '/workspace/projects/not-a-uuid', ho.token).expect(404);
  });

  it('serves styles and room types signed out, cached for a minute', async () => {
    const styles = await request(server()).get('/api/v1/workspace/styles').expect(200);
    expect(styles.headers['cache-control']).toBe('public, max-age=60');
    WorkspaceStyleList.parse(styles.body);
    const types = await request(server()).get('/api/v1/workspace/room-types').expect(200);
    expect(types.headers['cache-control']).toBe('public, max-age=60');
    const list = WorkspaceRoomTypeList.parse(types.body).items;
    expect(list).toHaveLength(14);
    expect(list.slice(0, 3).map((i) => i.value)).toEqual(['auto', 'living', 'bedroom_master']);
    expect(list.find((i) => i.value === 'pooja')?.label).toBe('Pooja room or corner');
  });
});

describe('projects', () => {
  it('creates from a saved room (201, Location) as a workspace project', async () => {
    const { setId, files } = await room(ho.token, ho.userId);
    const res = await api('post', '/workspace/projects', ho.token)
      .send({ source_photo_set_id: setId })
      .expect(201);
    const p = WorkspaceProject.parse(res.body);
    expect(res.headers.location).toBe(`/api/v1/workspace/projects/${p.id}`);
    expect(p).toMatchObject({
      title: 'Room redesign',
      room_type: 'auto',
      source_photo_set_id: setId,
      source_file_id: files[0],
      thumbnail_file_id: files[0],
      settings: {},
      versions: [],
      runs: [],
      references: [],
      turns: [],
      active_run: false,
      limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3 },
    });
    expect(p.uses).toEqual({});
    const [row] = await h.db.sql<{ kind: string; room_type: string }[]>`
      SELECT kind, room_type::text FROM design_projects WHERE id = ${p.id}`;
    expect(row).toEqual({ kind: 'workspace', room_type: 'other' });
  });

  it('creates from one photo through a one-photo saved room, and replays the same key', async () => {
    const file = await photo(ho.userId);
    const key = randomUUID();
    const first = WorkspaceProject.parse(
      (
        await api('post', '/workspace/projects', ho.token, key)
          .send({ source_file_id: file, title: 'Pooja corner' })
          .expect(201)
      ).body,
    );
    expect(first).toMatchObject({ title: 'Pooja corner', source_file_id: file });
    expect(first.source_photo_set_id).not.toBeNull();
    const again = await api('post', '/workspace/projects', ho.token, key)
      .send({ source_file_id: file, title: 'Pooja corner' })
      .expect(201);
    expect(again.body.id).toBe(first.id);
    // A new request for the same photo reuses its saved room (a photo is in one room at most).
    const second = WorkspaceProject.parse(
      (
        await api('post', '/workspace/projects', ho.token)
          .send({ source_file_id: file })
          .expect(201)
      ).body,
    );
    expect(second.id).not.toBe(first.id);
    expect(second.source_photo_set_id).toBe(first.source_photo_set_id);
    // Someone else's photo, or none, is 404; two sources is 400.
    const theirs = await photo(other.userId);
    await api('post', '/workspace/projects', ho.token).send({ source_file_id: theirs }).expect(404);
    const bad = await api('post', '/workspace/projects', ho.token)
      .send({ source_file_id: file, source_photo_set_id: first.source_photo_set_id })
      .expect(400);
    expect(code(bad.body).code).toBe('VALIDATION_FAILED');
    await api('post', '/workspace/projects', ho.token).send({}).expect(400);
  });

  it('hands an earlier redesign into the workspace; the second hand-off returns the same project', async () => {
    const { setId } = await room(ho.token, ho.userId);
    const redesign = RoomRedesign.parse(
      (
        await api('post', '/rooms/redesigns', ho.token)
          .send({
            set_id: setId,
            description: 'Warm wood and more plants',
            variations: 2,
            budget: 'makeover',
          })
          .expect(202)
      ).body,
    );
    const first = await api('post', '/workspace/projects', ho.token)
      .send({ from_redesign_run_id: redesign.run.id })
      .expect(201);
    const p = WorkspaceProject.parse(first.body);
    expect(p.id).toBe(redesign.project_id);
    expect(p.source_photo_set_id).toBe(setId);
    expect(p.settings).toMatchObject({
      prompt: 'Warm wood and more plants',
      concepts: 2,
      preservation: 'flexible',
    });
    expect(p.runs.map((r) => r.run_id)).toEqual([redesign.run.id]);
    expect(p.active_run).toBe(true);
    const second = await api('post', '/workspace/projects', ho.token)
      .send({ from_redesign_run_id: redesign.run.id })
      .expect(200);
    expect(second.body.id).toBe(p.id);
    await api('post', '/workspace/projects', other.token)
      .send({ from_redesign_run_id: redesign.run.id })
      .expect(404);
  });

  it('lists newest activity first; opening a project sets last_opened_at and moves it up', async () => {
    const m = await memberFactory(h, '98713')('Kavya Rao', 'homeowner');
    const a = await newProject(m);
    const b = await newProject(m);
    let list = WorkspaceProjectList.parse(
      (await api('get', '/workspace/projects', m.token).expect(200)).body,
    );
    expect(list.items.map((i) => i.id)).toEqual([b.id, a.id]);
    expect(list.next).toBeNull();
    const before = a.last_opened_at!;
    await new Promise((r) => setTimeout(r, 20));
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${a.id}`, m.token).expect(200)).body,
    );
    expect(Date.parse(opened.last_opened_at!)).toBeGreaterThan(Date.parse(before));
    list = WorkspaceProjectList.parse(
      (await api('get', '/workspace/projects', m.token).expect(200)).body,
    );
    expect(list.items.map((i) => i.id)).toEqual([a.id, b.id]);
    await api('get', '/workspace/projects?before=garbage', m.token).expect(400);
  });

  it('pages with the before cursor', async () => {
    const m = await memberFactory(h, '98714')('Ravi Shah', 'homeowner');
    const { setId } = await room(m.token, m.userId);
    for (let i = 0; i < 52; i++) {
      await h.db.sql`
        INSERT INTO design_projects (owner_user_id, title, room_type, kind, source_photo_set_id)
        VALUES (${m.userId}, ${`Room ${i}`}, 'living', 'workspace', ${setId})`;
    }
    const page1 = WorkspaceProjectList.parse(
      (await api('get', '/workspace/projects', m.token).expect(200)).body,
    );
    expect(page1.items).toHaveLength(50);
    expect(page1.next).not.toBeNull();
    const page2 = WorkspaceProjectList.parse(
      (await api('get', `/workspace/projects?before=${page1.next}`, m.token).expect(200)).body,
    );
    expect(page2.items).toHaveLength(2);
    expect(page2.next).toBeNull();
    const ids = new Set([...page1.items, ...page2.items].map((i) => i.id));
    expect(ids.size).toBe(52);
  });

  it('renames and replaces the settings draft; the room type follows the draft', async () => {
    const p = await newProject(ho);
    const res = await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({
        title: 'Living room redesign',
        settings: {
          room_type: 'bedroom_guest',
          prompt: 'Calm and light',
          preservation: 'flexible',
          lighting: { time_of_day: 'evening' },
          materials: { floor: 'wood' },
          concepts: 2,
        },
      })
      .expect(200);
    const u = WorkspaceProject.parse(res.body);
    expect(u.title).toBe('Living room redesign');
    expect(u.room_type).toBe('bedroom_guest');
    expect(u.settings).toMatchObject({
      prompt: 'Calm and light',
      lighting: { time_of_day: 'evening' },
    });
    const [row] = await h.db.sql<{ room_type: string }[]>`
      SELECT room_type::text FROM design_projects WHERE id = ${p.id}`;
    expect(row!.room_type).toBe('bedroom');
    // Replaced whole.
    const again = WorkspaceProject.parse(
      (
        await api('patch', `/workspace/projects/${p.id}`, ho.token)
          .send({ settings: {} })
          .expect(200)
      ).body,
    );
    expect(again.settings).toEqual({});
    for (const body of [
      {},
      { title: 'x'.repeat(81) },
      { settings: { prompt: '<b>' } },
      { settings: { nonce: 'x'.repeat(20) } },
      { settings: { camera: { mode: 'manual' } } },
    ]) {
      const bad = await api('patch', `/workspace/projects/${p.id}`, ho.token)
        .send(body)
        .expect(400);
      expect(code(bad.body).code).toBe('VALIDATION_FAILED');
    }
    await setting('ai.workspace', {
      max_concepts: 4,
      max_references: 3,
      prompt_max_chars: 100,
      edit_feather_px: 8,
    });
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { prompt: 'y'.repeat(101) } })
      .expect(400);
  });

  it('deletes softly (204); the project is then 404 and leaves the list', async () => {
    const p = await newProject(ho);
    await api('delete', `/workspace/projects/${p.id}`, ho.token).expect(204);
    await api('get', `/workspace/projects/${p.id}`, ho.token).expect(404);
    const list = WorkspaceProjectList.parse(
      (await api('get', '/workspace/projects', ho.token).expect(200)).body,
    );
    expect(list.items.some((i) => i.id === p.id)).toBe(false);
    const [row] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM design_projects WHERE id = ${p.id}`;
    expect(row!.deleted).toBe(true);
  });
});

describe('generations', () => {
  it('answers 202 with a compiler 3 run (ARD 07): controls in params, no spec until the worker makes it', async () => {
    const p = await newProject(ho);
    const specsBefore = await count('workspace_specs', ho.userId);
    const res = await generate(ho.token, p.id, {
      settings: {
        prompt: 'Warmer, call me on 9876543210',
        lighting: { time_of_day: 'golden_hour' },
      },
      concepts: 2,
    }).expect(202);
    expect(res.headers.location).toBe(`/api/v1/workspace/projects/${p.id}`);
    expect(res.headers['idempotent-replayed']).toBeUndefined();
    const run = WorkspaceRun.parse(res.body);
    expect(run).toMatchObject({
      status: 'queued',
      stage: 'queued',
      use_returned: false,
      concepts: [],
      spec_id: null,
      brief_source: null,
      description_dropped: false,
    });
    const [a] = await h.db.sql<
      {
        nonce: string;
        spec_id: string | null;
        instruction_hash: string | null;
        prompt_version: string;
        params: Record<string, unknown> | string;
      }[]
    >`SELECT nonce, spec_id, instruction_hash, prompt_version, params FROM ai_runs WHERE id = ${run.run_id}`;
    const params = (typeof a!.params === 'string' ? JSON.parse(a!.params) : a!.params) as Record<
      string,
      unknown
    >;
    expect(a!.nonce).toMatch(/^[0-9a-f]{64}$/);
    // ARD 06 (R-10): the J-30 brief step makes the spec; the API stores the controls only.
    expect(a!.spec_id).toBeNull();
    expect(a!.instruction_hash).toBeNull();
    // ARD 08: compiler 4 and c4 (v3 plus references).
    expect(a!.prompt_version).toBe('c4');
    expect(params).toMatchObject({
      concepts: 2,
      project_id: p.id,
      compiler_version: 4,
      workspace: true,
    });
    expect(params.instruction).toBeUndefined();
    const controls = params.controls as Record<string, unknown>;
    expect(controls).toMatchObject({ concepts: 2, preservation: 'strict', references: [] });
    expect(controls.lighting).toEqual({ time_of_day: 'golden_hour', fixtures: 'auto' });
    expect(JSON.stringify(params)).not.toContain('9876543210');
    expect(await count('workspace_specs', ho.userId)).toBe(specsBefore);
    // The draft was saved with the request.
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(opened.settings.lighting).toEqual({ time_of_day: 'golden_hour' });
    expect(opened.active_run).toBe(true);
    expect(opened.runs[0]!.run_id).toBe(run.run_id);
  });

  it('replays the same settings inside 10 minutes; regenerate makes a new run', async () => {
    const p = await newProject(ho);
    const body = { settings: { prompt: 'Light oak floor' }, concepts: 1 };
    const first = WorkspaceRun.parse((await generate(ho.token, p.id, body).expect(202)).body);
    const specs = await count('workspace_specs', ho.userId);
    const again = await generate(ho.token, p.id, body).expect(202);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.run_id).toBe(first.run_id);
    expect(await count('workspace_specs', ho.userId)).toBe(specs);
    // While the first is active, Try again is refused as in progress, with the capability.
    const busy = await generate(ho.token, p.id, { ...body, regenerate: true }).expect(409);
    expect(code(busy.body)).toMatchObject({
      code: 'AI_RUN_IN_PROGRESS',
      details: { capability: 'room_redesign' },
    });
    await finish(ho.userId, first.run_id, 1);
    const replay = await generate(ho.token, p.id, body).expect(202);
    expect(replay.body.run_id).toBe(first.run_id);
    const fresh = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { ...body, regenerate: true }).expect(202)).body,
    );
    expect(fresh.run_id).not.toBe(first.run_id);
  });

  it('full flow: generate, the worker finishes, open shows concepts, keep makes the current version', async () => {
    const p = await newProject(ho);
    const run = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { settings: {}, concepts: 3 }).expect(202)).body,
    );
    const outputs = await finish(ho.userId, run.run_id, 3);
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    const shown = opened.runs.find((r) => r.run_id === run.run_id)!;
    expect(shown).toMatchObject({ status: 'done', stage: 'done', use_returned: false });
    expect(shown.concepts.map((c) => c.output_id)).toEqual(outputs);
    // The original photo is the first version.
    expect(opened.versions.map((v) => v.kind)).toEqual(['original']);
    const kept = WorkspaceProject.parse(
      (
        await api(
          'post',
          `/workspace/projects/${p.id}/versions/${outputs[1]}/keep`,
          ho.token,
        ).expect(200)
      ).body,
    );
    const current = kept.versions.find((v) => v.is_current)!;
    expect(current.kind).toBe('ai_redesign');
    expect(kept.current_version_id).toBe(current.id);
    expect(kept.thumbnail_file_id).toBe(current.file_id);
    expect(kept.runs[0]!.concepts.find((c) => c.output_id === outputs[1])!.kept).toBe(true);
    await api('post', `/workspace/projects/${p.id}/versions/${randomUUID()}/keep`, ho.token).expect(
      404,
    );
  });

  it('ARD 13: a concept being checked says checking; a held one hides its image; approved says nothing', async () => {
    const p = await newProject(ho);
    const run = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { settings: {}, concepts: 3 }).expect(202)).body,
    );
    const outputs = await finish(ho.userId, run.run_id, 3);
    const statuses = ['approved', 'pending', 'flagged'];
    for (const [i, status] of statuses.entries()) {
      await h.db.sql`
        UPDATE files SET moderation_status = ${status}::moderation_status
         WHERE id = (SELECT file_id FROM ai_run_outputs WHERE id = ${outputs[i]!})`;
    }
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    const concepts = opened.runs.find((r) => r.run_id === run.run_id)!.concepts;
    expect(concepts[0]!.review).toBeUndefined();
    expect(concepts[0]!.file_id).not.toBeNull();
    expect(concepts[1]!.review).toBe('checking');
    expect(concepts[1]!.file_id).not.toBeNull();
    expect(concepts[2]!.review).toBe('held');
    expect(concepts[2]!.file_id).toBeNull();
  });

  it('answers not_set_up before anything is written', async () => {
    const p = await newProject(ho);
    await setting('ai.routes', {
      ...routes,
      room_redesign: { ...routes.room_redesign, primary: 'gemini' },
    });
    await setting('ai.providers', { ...providers, gemini: { enabled: true } });
    const runs = await count('ai_runs', ho.userId);
    const specs = await count('workspace_specs', ho.userId);
    const res = await generate(ho.token, p.id, {
      settings: { prompt: 'Brighter' },
      concepts: 1,
    }).expect(503);
    expect(code(res.body)).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'not_set_up' },
    });
    expect(await count('ai_runs', ho.userId)).toBe(runs);
    expect(await count('workspace_specs', ho.userId)).toBe(specs);
    const [row] = await h.db.sql<{ s: unknown }[]>`
      SELECT workspace_settings AS s FROM design_projects WHERE id = ${p.id}`;
    expect(JSON.stringify(row!.s)).not.toContain('Brighter');
    // Projects, settings and versions still work without a key.
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ title: 'Still here' })
      .expect(200);
  });

  it('asks for consent (403) when AI consent was withdrawn', async () => {
    const m = await memberFactory(h, '98715')('Neha Das', 'homeowner');
    const p = await newProject(m);
    await aiConsent(m.token, 'given');
    await aiConsent(m.token, 'withdrawn');
    const res = await generate(m.token, p.id, { settings: {}, concepts: 1 }).expect(403);
    expect(code(res.body).code).toBe('AI_CONSENT_REQUIRED');
  });

  it('answers 429 with reset_at at the limit, and shows the uses', async () => {
    const p = await newProject(ho);
    await setting('ai.limits', { room_redesign: { count: 0, period_days: 7, warn_at: 2 } });
    const specs = await count('workspace_specs', ho.userId);
    const res = await generate(ho.token, p.id, { settings: {}, concepts: 1 }).expect(429);
    expect(code(res.body).code).toBe('AI_LIMIT_REACHED');
    expect(code(res.body).details).toHaveProperty('reset_at');
    expect(await count('workspace_specs', ho.userId)).toBe(specs);
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(opened.uses).toMatchObject({ remaining: 0, limit: 0, period_days: 7 });
    expect(opened.uses.reset_at).toBeDefined();
  });

  it('refuses above the stored concepts cap (400) after the gateway checks', async () => {
    const p = await newProject(ho);
    await setting('ai.workspace', {
      max_concepts: 2,
      max_references: 3,
      prompt_max_chars: 1000,
      edit_feather_px: 8,
    });
    const res = await generate(ho.token, p.id, { settings: {}, concepts: 3 }).expect(400);
    expect(code(res.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: '$.concepts', rule: 'max_concepts', max: 2 }] },
    });
    await generate(ho.token, p.id, { settings: {}, concepts: 5 }).expect(400);
  });

  it('pauses (503) when the reservation would pass the envelope, writing no run', async () => {
    const p = await newProject(ho);
    const registry = h.app.get<AiRegistry>(AI_REGISTRY);
    const fake = registry.resolve('room_redesign', routes, providers as never).primary;
    const spy = vi.spyOn(fake, 'estimate').mockReturnValue({ paise: 500, basis: 'test estimate' });
    try {
      const spent = await h.app.get(AiGatewayService).monthSpend();
      await setting('ai.envelope_paise_month', spent + 100);
      const runs = await count('ai_runs', ho.userId);
      const specs = await count('workspace_specs', ho.userId);
      const res = await generate(ho.token, p.id, {
        settings: { prompt: 'Envelope' },
        concepts: 2,
      }).expect(503);
      expect(code(res.body)).toMatchObject({ code: 'AI_DISABLED', details: { reason: 'paused' } });
      expect(await count('ai_runs', ho.userId)).toBe(runs);
      expect(await count('workspace_specs', ho.userId)).toBe(specs);
      // With room for the estimate, the run is made and holds its reservation.
      await setting('ai.envelope_paise_month', spent + 10_000);
      const run = WorkspaceRun.parse(
        (
          await generate(ho.token, p.id, { settings: { prompt: 'Envelope' }, concepts: 2 }).expect(
            202,
          )
        ).body,
      );
      const [a] = await h.db.sql<{ reserved_paise: number }[]>`
        SELECT reserved_paise FROM ai_runs WHERE id = ${run.run_id}`;
      expect(a!.reserved_paise).toBe(500);
      // The reservation in flight counts against the next request.
      expect(await h.app.get(AiGatewayService).monthSpend()).toBe(spent + 500);
    } finally {
      spy.mockRestore();
    }
  });

  it('shows a failed run with nothing made as use_returned, as J-30 records it', async () => {
    const p = await newProject(ho);
    const run = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { settings: {}, concepts: 2 }).expect(202)).body,
    );
    await h.db.sql`
      UPDATE ai_runs SET status = 'failed', error_code = 'PROVIDER_UNAVAILABLE', finished_at = now(),
             reserved_paise = 0, progress = '{"stage":"storing","use_returned":true}'::jsonb
       WHERE id = ${run.run_id}`;
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, ho.token).expect(200)).body,
    );
    expect(opened.runs[0]).toMatchObject({
      run_id: run.run_id,
      status: 'failed',
      stage: 'failed',
      error_code: 'PROVIDER_UNAVAILABLE',
      use_returned: true,
      concepts: [],
    });
    expect(opened.active_run).toBe(false);
  });

  it('needs a photo to generate', async () => {
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type, kind)
      VALUES (${ho.userId}, 'No photo', 'living', 'workspace') RETURNING id`;
    const res = await generate(ho.token, p!.id, { settings: {}, concepts: 1 }).expect(400);
    expect(code(res.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ rule: 'no_photo' }] },
    });
  });
});

describe('versions from a workspace project', () => {
  it('a duplicate of a workspace version is a workspace project with the same photo and draft', async () => {
    const p = await newProject(ho);
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { prompt: 'Keep the jhoola' } })
      .expect(200);
    const run = WorkspaceRun.parse(
      (
        await generate(ho.token, p.id, {
          settings: { prompt: 'Keep the jhoola' },
          concepts: 1,
        }).expect(202)
      ).body,
    );
    const [out] = await finish(ho.userId, run.run_id, 1);
    const kept = WorkspaceProject.parse(
      (await api('post', `/workspace/projects/${p.id}/versions/${out}/keep`, ho.token).expect(200))
        .body,
    );
    const res = await api('post', `/rooms/versions/${kept.current_version_id}/duplicate`, ho.token)
      .send({})
      .expect(201);
    const copyId = (res.body as { project_id: string }).project_id;
    const [copy] = await h.db.sql<
      { kind: string; source_photo_set_id: string | null; title: string }[]
    >`SELECT kind, source_photo_set_id, title FROM design_projects WHERE id = ${copyId}`;
    expect(copy).toMatchObject({ kind: 'workspace', source_photo_set_id: p.source_photo_set_id });
    const opened = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${copyId}`, ho.token).expect(200)).body,
    );
    expect(opened.settings.prompt).toBe('Keep the jhoola');
  });
});
