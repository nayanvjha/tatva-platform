import { createHash, randomUUID } from 'node:crypto';
import { ErrorEnvelope, RoomPhotoSet, WorkspaceProject, WorkspaceRun } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteCatalogue } from '../src/common/access/route-catalogue';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 13 (07-RELEASE/01-AUTHZ-REVIEW.md): the authorization sweep of every member engine route.
 * The routes come from the live RouteCatalogue (not from docs) under `/api/v1/workspace`,
 * `/api/v1/rooms` and `/api/v1/ai`. For each route with an owned id, member B acting on member A's
 * ids gets exactly the answer B gets for an id that does not exist (no existence leak), and that
 * answer is 404 NOT_FOUND; malformed ids answer 404; signed-out calls answer 401; a professional
 * gets 403 on the workspace. `ai_master` files are never served, not even to their owner, and no
 * member payload names one. No object storage is written (rows as J-12 and J-30 leave them).
 */

let h: Harness;
let a: { token: string; userId: string };
let b: { token: string; userId: string };
let pro: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.safeParse(body).data?.error.code ?? null;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

type Method = 'get' | 'post' | 'patch' | 'delete' | 'put';
const call = (method: Method, path: string, token?: string) => {
  const r = request(server())[method](path).set('Idempotency-Key', randomUUID());
  return token ? r.set(bearer(token)) : r;
};

async function photo(owner: string, purpose: 'ai_input' | 'ai_output' | 'ai_master' = 'ai_input') {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'approved', true, now(),
            ${purpose === 'ai_input' ? 'user_upload' : 'ai_output'})`;
  return id;
}

/** Member A's ids, used to fill every route parameter. */
const ids: Record<string, string> = {};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const member = memberFactory(h, '98713');
  a = await member('Asha Rao', 'homeowner');
  b = await member('Bina Shah', 'homeowner');
  pro = await member('Prakash Das', 'professional');
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await call('post', '/api/v1/me/consents', a.token)
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
  await call('post', '/api/v1/me/consents', b.token)
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
  const [r] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  await setting('ai.routes', {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  const [p] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  await setting('ai.providers', { ...p!.value, fake: { enabled: true } });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });

  // A: a saved room, a workspace project, one finished run with a kept concept (a version).
  const files = [await photo(a.userId), await photo(a.userId)];
  const set = RoomPhotoSet.parse(
    (await call('post', '/api/v1/rooms/photo-sets', a.token).send({ file_ids: files }).expect(201))
      .body,
  );
  const project = WorkspaceProject.parse(
    (
      await call('post', '/api/v1/workspace/projects', a.token)
        .send({ source_photo_set_id: set.id })
        .expect(201)
    ).body,
  );
  const run = WorkspaceRun.parse(
    (
      await call('post', `/api/v1/workspace/projects/${project.id}/generations`, a.token)
        .send({ settings: {}, concepts: 1 })
        .expect(202)
    ).body,
  );
  const out = await photo(a.userId, 'ai_output');
  const master = await photo(a.userId, 'ai_master');
  const [o] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id, master_file_id)
    VALUES (${run.run_id}, 0, ${out}, ${master}) RETURNING id`;
  await h.db.sql`
    UPDATE ai_runs SET status = 'done', images_out = 1, finished_at = now(), reserved_paise = 0,
           progress = '{"stage":"storing"}'::jsonb WHERE id = ${run.run_id}`;
  const kept = WorkspaceProject.parse(
    (
      await call(
        'post',
        `/api/v1/workspace/projects/${project.id}/versions/${o!.id}/keep`,
        a.token,
      ).expect(200)
    ).body,
  );
  Object.assign(ids, {
    project: project.id,
    photoSet: set.id,
    photo: files[0]!,
    run: run.run_id,
    output: o!.id,
    outputFile: out,
    master,
    version: kept.current_version_id!,
  });
});

afterAll(async () => {
  await h?.close();
});

/** Route parameter to member A's id; `null` means "an id nobody owns" is the only test. */
function fill(path: string, param: string): string | null {
  if (param === 'id' && path.includes('/workspace/projects/')) return ids.project!;
  if (param === 'projectId') return ids.project!;
  if (param === 'versionId') return ids.version!;
  if (param === 'id' && path.includes('/photo-sets/')) return ids.photoSet!;
  if (param === 'fileId') return ids.photo!;
  if (param === 'runId') return ids.run!;
  if (param === 'id' && path.startsWith('/api/v1/ai/runs/')) return ids.run!;
  if (param === 'outputId') return ids.output!;
  return null;
}

/** Routes with no owned id to test, each with its reason (listed in the authz review). */
const NOT_OWNED: Record<string, string> = {
  'GET /api/v1/rooms/shared/:token': 'public share link; token checked by the shares e2e',
  'GET /api/v1/rooms/received/:conversationId/:shareId':
    'conversation participant check (shares e2e)',
};

function routes() {
  return h.app
    .get(RouteCatalogue)
    .routes()
    .filter((r) =>
      ['/api/v1/workspace/', '/api/v1/rooms/', '/api/v1/ai/'].some((p) => r.path.startsWith(p)),
    )
    .filter((r) => r.path.includes('/:'))
    .filter((r) => !NOT_OWNED[`${r.method} ${r.path}`]);
}

/**
 * Valid bodies for routes that validate the body before the owner check, so the sweep reaches the
 * owner check (an invalid body answers 400 alike for every id, which proves nothing).
 */
const conv = randomUUID();
const BODY: Record<string, () => object> = {
  'PATCH /api/v1/ai/runs/:id/outputs/:outputId': () => ({ kept: true }),
  'POST /api/v1/ai/runs/:id/report': () => ({ output_id: ids.output!, reason: 'other' }),
  'POST /api/v1/ai/runs/:id/save-to-board': () => ({ output_id: ids.output!, new_board_name: 'B' }),
  'POST /api/v1/ai/runs/:id/share': () => ({ conversation_id: conv }),
  'PATCH /api/v1/ai/room-analysis/:runId': () => ({ room_type: 'living' }),
  'PATCH /api/v1/ai/briefs/:runId': () => ({ sections: { summary: 'x' } }),
  'POST /api/v1/ai/moodboards/:runId/swap': () => ({ facet: 'colour', index: 0 }),
  'PATCH /api/v1/rooms/photo-sets/:id': () => ({ main_file_id: ids.photo! }),
  'POST /api/v1/rooms/photo-sets/:id/photos': () => ({ file_id: ids.photo! }),
  'PATCH /api/v1/rooms/readings/:runId': () => ({ walls_visible: 'two' }),
  'POST /api/v1/rooms/redesigns/:runId/revise': () => ({
    from_file_id: ids.outputFile!,
    description: 'Lighter walls',
  }),
  'POST /api/v1/rooms/redesigns/:runId/save': () => ({ file_id: ids.outputFile! }),
  'POST /api/v1/rooms/versions/:versionId/restore': () => ({ expected_current_version_id: null }),
  'PATCH /api/v1/rooms/versions/:versionId': () => ({ label: 'Mine' }),
  'POST /api/v1/rooms/versions/:versionId/exports': () => ({ kind: 'image' }),
  'POST /api/v1/rooms/versions/:versionId/approve': () => ({ confirm: true }),
  'POST /api/v1/rooms/versions/:versionId/send': () => ({ conversation_id: conv }),
};

/**
 * Routes whose capability is off in this harness answer 503 before any lookup, alike for every
 * id; the owner check behind them is covered by their own suites (named in the authz review).
 */
const GATED_FIRST: Record<string, string> = {
  'POST /api/v1/ai/moodboards/:runId/save-as-board': 'moodboard capability off (ai-moodboard.e2e)',
  'POST /api/v1/ai/moodboards/:runId/swap': 'moodboard capability off (ai-moodboard.e2e)',
  'PATCH /api/v1/ai/briefs/:runId': 'design_brief capability off (ai-brief.e2e)',
  // G-11: the image engine routes answer 404 FEATURE_OFF while their image_* switch is off (as here);
  // their owner checks are in image-engine.e2e.
  'POST /api/v1/workspace/projects/:id/masked-edits': 'image_edit off (image-engine.e2e)',
  'GET /api/v1/workspace/projects/:id/masked-edits/:editId': 'image_edit off (image-engine.e2e)',
  'POST /api/v1/workspace/projects/:id/variations': 'image_generate off (image-engine.e2e)',
  'POST /api/v1/ai/images/:outputId/outpaint': 'image_outpaint off (image-engine.e2e)',
  'POST /api/v1/ai/images/:outputId/enhance': 'image_enhance off (image-engine.e2e)',
  'POST /api/v1/ai/images/:outputId/upscale': 'image_upscale off (image-engine.e2e)',
  'GET /api/v1/ai/images/runs/:runId': 'image engine off (image-engine.e2e)',
};

const build = (path: string, pick: (param: string) => string) =>
  path.replace(/:([A-Za-z]+)/g, (_m, p: string) => pick(p));

describe('cross-member access answers like a missing id (404)', () => {
  it('covers every member engine route with an owned id', () => {
    const list = routes().map((r) => `${r.method} ${r.path}`);
    process.stdout.write(`${list.sort().join('\n')}\n`);
    expect(list.length).toBeGreaterThan(40);
  });

  it('member A reaches their own project (sanity: the ids are real)', async () => {
    await call('get', `/api/v1/workspace/projects/${ids.project}`, a.token).expect(200);
  });

  it('B on A ids equals B on unknown ids, and both are 404 NOT_FOUND', async () => {
    const leaks: string[] = [];
    const not404: string[] = [];
    for (const r of routes()) {
      const method = r.method.toLowerCase() as Method;
      const owned = build(r.path, (p) => fill(r.path, p) ?? randomUUID());
      const missing = build(r.path, () => randomUUID());
      await h.valkey.flushdb();
      const label = `${r.method} ${r.path}`;
      const body = BODY[label]?.() ?? {};
      const theirs = await call(method, owned, b.token).send(body);
      const none = await call(method, missing, b.token).send(body);
      if (theirs.status !== none.status || code(theirs.body) !== code(none.body))
        leaks.push(
          `${label}: ${theirs.status}/${code(theirs.body)} vs ${none.status}/${code(none.body)}`,
        );
      if (GATED_FIRST[label]) continue;
      // `/ai` runs answer their own not-found code (AI_RUN_NOT_FOUND); every other route NOT_FOUND.
      const want =
        r.path.startsWith('/api/v1/ai/') ||
        label.includes('/readings/') ||
        label.includes('/redesigns/')
          ? ['NOT_FOUND', 'AI_RUN_NOT_FOUND']
          : ['NOT_FOUND'];
      if (theirs.status !== 404 || !want.includes(code(theirs.body) ?? ''))
        not404.push(`${label}: ${theirs.status}/${code(theirs.body)}`);
    }
    expect(leaks).toEqual([]);
    expect(not404).toEqual([]);
  });

  it('malformed ids answer 404 on every workspace route', async () => {
    for (const r of routes().filter((x) => x.path.startsWith('/api/v1/workspace/'))) {
      // One rate-limit window per route, as above, so a shared write class never answers 429.
      await h.valkey.flushdb();
      const res = await call(
        r.method.toLowerCase() as Method,
        build(r.path, () => 'not-a-uuid'),
        a.token,
      ).send({});
      expect(res.status, `${r.method} ${r.path}`).toBe(404);
    }
  });

  it('signed-out calls answer 401 on every member route', async () => {
    const open: string[] = [];
    for (const r of routes()) {
      const res = await call(
        r.method.toLowerCase() as Method,
        build(r.path, () => randomUUID()),
      ).send({});
      if (res.status !== 401) open.push(`${r.method} ${r.path}: ${res.status}`);
    }
    expect(open).toEqual([]);
  });

  it('a professional is refused the workspace (403)', async () => {
    expect((await call('get', '/api/v1/workspace/projects', pro.token)).status).toBe(403);
    expect((await call('get', `/api/v1/workspace/projects/${ids.project}`, pro.token)).status).toBe(
      403,
    );
  });
});

describe('untagged masters are never served (D-ARD-07)', () => {
  it('GET /files/:id answers 404 for a master, even to its owner', async () => {
    const res = await call('get', `/api/v1/files/${ids.master}`, a.token);
    expect(res.status).toBe(404);
    expect(code(res.body)).toBe('NOT_FOUND');
  });

  it('no member payload names a master id', async () => {
    const bodies = await Promise.all([
      call('get', `/api/v1/workspace/projects/${ids.project}`, a.token),
      call('get', '/api/v1/workspace/projects', a.token),
      call('get', `/api/v1/rooms/projects/${ids.project}/versions`, a.token),
      call('get', `/api/v1/ai/runs/${ids.run}`, a.token),
    ]);
    for (const res of bodies) {
      expect(res.status).toBeLessThan(300);
      expect(JSON.stringify(res.body)).not.toContain(ids.master);
    }
  });
});

/**
 * AI3-11: `POST /workspace/spatial-plans` has no path id (the sweep above takes only routes with
 * one); its one owned id is `workspace_project_id` in the body. Signed out 401, a professional 403,
 * and member B naming A's workspace project answers exactly as an unknown id (404), with no room made.
 */
describe('AI3-11 spatial plans (no path id)', () => {
  const body = (workspace?: string) => ({
    room_type: 'bedroom',
    name: 'Bedroom',
    dimensions: { width_mm: 3658, depth_mm: 4267, ceiling_height_mm: 2896 },
    entered_unit: 'ft_in',
    brief: { furniture: ['Queen bed'] },
    ...(workspace ? { workspace_project_id: workspace } : {}),
  });

  it('is covered: 401 signed out, 403 professional, 404 alike for foreign and unknown workspace ids', async () => {
    await setting('features.design_studio', { enabled: true });
    await setting('features.spatial_plan', { enabled: true });
    try {
      await h.valkey.flushdb();
      expect((await call('post', '/api/v1/workspace/spatial-plans').send(body())).status).toBe(401);
      expect(
        (await call('post', '/api/v1/workspace/spatial-plans', pro.token).send(body())).status,
      ).toBe(403);
      const [before] = await h.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${b.userId}`;
      const theirs = await call('post', '/api/v1/workspace/spatial-plans', b.token).send(
        body(ids.project),
      );
      const none = await call('post', '/api/v1/workspace/spatial-plans', b.token).send(
        body(randomUUID()),
      );
      expect([theirs.status, code(theirs.body)]).toEqual([404, 'NOT_FOUND']);
      expect([none.status, code(none.body)]).toEqual([404, 'NOT_FOUND']);
      const [after] = await h.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${b.userId}`;
      expect(after!.n).toBe(before!.n);
    } finally {
      await setting('features.spatial_plan', { enabled: false });
    }
  });
});
