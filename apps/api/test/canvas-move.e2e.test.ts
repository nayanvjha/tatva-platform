import { randomUUID } from 'node:crypto';
import {
  CanvasDocument,
  CanvasVersionRestored,
  ErrorEnvelope,
  HomeProjectDetail,
  SpineProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W2.01 (server half): moving a canvas into a home project, with permissions, project
 * asset rows and provenance; restoring a 2,000-element version in linear time.
 */
let h: Harness;
type Who = { token: string; userId: string };
let owner: Who;
let editor: Who;
let commenter: Who;
let viewer: Who;
let projectId: string;
const PREFIX = '97560';
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setFlag = (key: string, enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = value || ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
  patch: (p: string, b: object) => request(server()).patch(`/api/v1${p}`).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(`/api/v1${p}`).set(bearer(t)),
});

async function join(who: Who, role: string, seq: number) {
  await as(owner.token)
    .post(`/home-projects/${projectId}/members`, {
      phone: `${PREFIX}${String(seq).padStart(5, '0')}`,
      role,
    })
    .expect(201);
  const mine = SpineProjectList.parse((await as(who.token).get('/me/projects').expect(200)).body);
  await as(who.token)
    .post(`/me/project-invites/${mine.data.find((p) => p.id === projectId)!.invite_id}/accept`)
    .expect(200);
}
beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  editor = await make('Ravi Kumar', 'professional');
  commenter = await make('Meera Iyer', 'homeowner');
  await h.valkey.flushdb();
  viewer = await make('Kabir Das', 'homeowner');
  await h.valkey.flushdb();
  for (const f of [
    'plan_studio',
    'project_spine',
    'canvas_web',
    'canvas_export',
    'canvas_comments',
    'canvas_sharing',
  ])
    await setFlag(`features.${f}`, true);
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(editor, 'editor', 1);
  await join(commenter, 'commenter', 2);
  await join(viewer, 'viewer', 3);
});
afterAll(async () => {
  await h?.close();
});

async function looseCanvas(ownerId: string): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO canvas_documents (owner_user_id, title) VALUES (${ownerId}, 'Loose board') RETURNING id`;
  return d!.id;
}
const projectOf = async (id: string) =>
  (
    await h.db.sql<
      { project_id: string | null }[]
    >`SELECT project_id FROM canvas_documents WHERE id = ${id}`
  )[0]!.project_id;

describe('moving a canvas into a project (W2.01)', () => {
  it('AC-10: a project that does not exist is 404 and nothing changes', async () => {
    const c = await looseCanvas(owner.userId);
    await as(owner.token)
      .patch(`/canvas/documents/${c}`, { home_project_id: randomUUID() })
      .expect(404);
    expect(await projectOf(c)).toBeNull();
  });

  it('AC-05: a viewer of the project cannot move their own canvas into it', async () => {
    const c = await looseCanvas(viewer.userId);
    const res = await as(viewer.token)
      .patch(`/canvas/documents/${c}`, { home_project_id: projectId })
      .expect(403);
    expect(codeOf(res.body)).toBe('FORBIDDEN');
    expect(await projectOf(c)).toBeNull();
  });

  it('AC-06: the owner who edits the project moves it in; one canvas_document asset row exists', async () => {
    const c = await looseCanvas(owner.userId);
    const moved = CanvasDocument.parse(
      (
        await as(owner.token)
          .patch(`/canvas/documents/${c}`, { home_project_id: projectId })
          .expect(200)
      ).body,
    );
    expect(moved.project_id).toBe(projectId);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_assets
       WHERE project_id = ${projectId} AND kind = 'canvas_document' AND canvas_document_id = ${c}
         AND deleted_at IS NULL`;
    expect(n!.n).toBe(1);
    // A rename alone still works.
    await as(owner.token)
      .patch(`/canvas/documents/${c}`, { title: 'Living room ideas' })
      .expect(200);
    await as(owner.token).patch(`/canvas/documents/${c}`, {}).expect(400);
  });
});

describe('restoring a large version (W2.01, AC-08)', () => {
  it('restores 2,000 elements with every element back', async () => {
    const c = await looseCanvas(owner.userId);
    await h.db.sql`
      INSERT INTO canvas_elements (id, document_id, parent_id, type, z, x, y, w, h, rotation, props, created_by)
      SELECT gen_random_uuid(), ${c}, NULL, 'shape', g, g, g, 10, 10, 0, '{"shape":"rect","fill":"neutral"}'::jsonb, ${owner.userId}
        FROM generate_series(1, 2000) g`;
    await as(owner.token).post(`/canvas/documents/${c}/versions`, { label: 'Big' }).expect(201);
    const t0 = Date.now();
    const restored = CanvasVersionRestored.parse(
      (await as(owner.token).post(`/canvas/documents/${c}/versions/1/restore`).expect(200)).body,
    );
    expect(restored.elements).toHaveLength(2000);
    expect(Date.now() - t0).toBeLessThan(20_000);
  }, 60_000);
});
