import { randomUUID } from 'node:crypto';
import {
  CanvasDocument,
  CanvasDocumentFull,
  CanvasOpResult,
  ErrorEnvelope,
  HomeProjectDetail,
  ProjectMember,
  SpineProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-13: Creative Canvas documents on the real AppModule: the switch, CRUD, op batches, the field
 * merge (different fields of a stale batch merge, the same field is a 409 with the current rows),
 * limits, props validation, parent rules, the access matrix through a spine project (owner, editor,
 * viewer, stranger) and imports of an upload and a project asset.
 */
let h: Harness;
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
let projectId: string;
const PREFIX = '97540';
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
  patch: (p: string, b: object) => request(server()).patch(`/api/v1${p}`).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(`/api/v1${p}`).set(bearer(t)),
});
const shape = (o: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  type: 'shape',
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  rotation: 0,
  props: { shape: 'rectangle', fill: 'sage' },
  locked: false,
  ...o,
});

async function join(who: { token: string }, role: string, seq: number) {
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
  h = await createHarness({ valkeyDb: 14 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  editor = await make('Ravi Kumar', 'professional');
  viewer = await make('Kabir Das', 'homeowner');
  await h.valkey.flushdb();
  stranger = await make('Neha Jain', 'homeowner');
  await setFlag('features.plan_studio', true);
  await setFlag('features.project_spine', true);
  await setFlag('features.canvas_web', true);
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(editor, 'editor', 1);
  await join(viewer, 'viewer', 2);
});
afterAll(async () => {
  await h?.close();
});

describe('switch and CRUD', () => {
  it('off answers 404 FEATURE_OFF', async () => {
    await setFlag('features.canvas_web', false);
    expect(codeOf((await as(owner.token).get('/canvas/documents').expect(404)).body)).toBe(
      'FEATURE_OFF',
    );
    await setFlag('features.canvas_web', true);
    await as(owner.token).get('/canvas/feed');
  });

  it('creates (idempotent) in a project as an asset, lists, renames and deletes', async () => {
    const key = randomUUID();
    const d = CanvasDocument.parse(
      (
        await as(owner.token)
          .post('/canvas/documents', { title: 'Kitchen ideas', home_project_id: projectId }, key)
          .expect(201)
      ).body,
    );
    const again = await as(owner.token)
      .post('/canvas/documents', { title: 'Kitchen ideas', home_project_id: projectId }, key)
      .expect(201);
    expect(again.body.id).toBe(d.id);
    const [a] = await h.db.sql<
      { kind: string }[]
    >`SELECT kind FROM project_assets WHERE canvas_document_id = ${d.id}`;
    expect(a!.kind).toBe('canvas_document');
    const list = (await as(viewer.token).get('/canvas/documents').expect(200)).body as {
      data: CanvasDocument[];
    };
    expect(list.data.find((x) => x.id === d.id)?.role).toBe('viewer');
    expect(
      (
        await as(editor.token)
          .patch(`/canvas/documents/${d.id}`, { title: 'Kitchen board' })
          .expect(200)
      ).body.title,
    ).toBe('Kitchen board');
    await as(editor.token).del(`/canvas/documents/${d.id}`).expect(404);
    await as(owner.token).del(`/canvas/documents/${d.id}`).expect(204);
    await as(owner.token).get(`/canvas/documents/${d.id}`).expect(404);
  });
});

describe('ops and the field merge', () => {
  let doc: string;
  let el: ReturnType<typeof shape>;
  it('applies a batch and bumps the version; a viewer and a stranger cannot write; a stranger cannot read', async () => {
    doc = CanvasDocument.parse(
      (
        await as(owner.token)
          .post('/canvas/documents', { title: 'Board', home_project_id: projectId }, randomUUID())
          .expect(201)
      ).body,
    ).id;
    el = shape();
    const r = CanvasOpResult.parse(
      (
        await as(editor.token)
          .post(`/canvas/documents/${doc}/ops`, {
            base_version: 1,
            ops: [{ op: 'create', element: el }],
          })
          .expect(200)
      ).body,
    );
    expect(r).toMatchObject({ version: 2, merged: false });
    await as(viewer.token)
      .post(`/canvas/documents/${doc}/ops`, { base_version: 2, ops: [{ op: 'delete', id: el.id }] })
      .expect(404);
    await as(stranger.token).get(`/canvas/documents/${doc}`).expect(404);
    const full = CanvasDocumentFull.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(full.elements.map((e) => e.id)).toEqual([el.id]);
  });

  it('a stale batch on a different field merges; the same field is a 409 with the current row', async () => {
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 2,
        ops: [{ op: 'update', id: el.id, fields: { x: 40 } }],
      })
      .expect(200);
    const merged = CanvasOpResult.parse(
      (
        await as(editor.token)
          .post(`/canvas/documents/${doc}/ops`, {
            base_version: 2,
            ops: [{ op: 'update', id: el.id, fields: { y: 30 } }],
          })
          .expect(200)
      ).body,
    );
    expect(merged).toMatchObject({ version: 4, merged: true });
    expect(merged.elements[0]).toMatchObject({ x: 40, y: 30 });
    const clash = await as(editor.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 2,
        ops: [{ op: 'update', id: el.id, fields: { x: 99 } }],
      })
      .expect(409);
    const err = ErrorEnvelope.parse(clash.body).error;
    expect(err.code).toBe('CANVAS_VERSION_CONFLICT');
    expect(err.details).toMatchObject({ version: 4, conflicts: [{ id: el.id, field: 'x' }] });
  });

  it('validates props per type, parents and cycles; deleting a frame deletes its children', async () => {
    const bad = await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 4,
        ops: [{ op: 'create', element: shape({ props: { shape: 'star' } }) }],
      })
      .expect(400);
    expect(codeOf(bad.body)).toBe('VALIDATION_FAILED');
    const frame = shape({ type: 'frame', props: { name: 'Page' } });
    const child = shape({ parent_id: frame.id, z: 2 });
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 4,
        ops: [
          { op: 'create', element: frame },
          { op: 'create', element: child },
        ],
      })
      .expect(200);
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 5,
        ops: [{ op: 'create', element: shape({ parent_id: el.id }) }],
      })
      .expect(400);
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 5,
        ops: [{ op: 'delete', id: frame.id }],
      })
      .expect(200);
    const full = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(full.elements.map((e) => e.id)).toEqual([el.id]);
  });

  it('refuses past the element limit and an oversized batch', async () => {
    await h.db
      .sql`UPDATE settings SET value = '{"elements_per_document":10,"ops_per_batch":3,"props_bytes":16384}'::jsonb WHERE key = 'canvas.limits'`;
    const many = Array.from({ length: 4 }, () => ({ op: 'create', element: shape() }));
    expect(
      codeOf(
        (
          await as(owner.token)
            .post(`/canvas/documents/${doc}/ops`, { base_version: 6, ops: many })
            .expect(422)
        ).body,
      ),
    ).toBe('CANVAS_LIMIT_REACHED');
    await h.db
      .sql`UPDATE settings SET value = '{"elements_per_document":10,"ops_per_batch":200,"props_bytes":16384}'::jsonb WHERE key = 'canvas.limits'`;
    const ten = Array.from({ length: 10 }, () => ({ op: 'create', element: shape() }));
    const r = await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, { base_version: 6, ops: ten })
      .expect(422);
    expect(ErrorEnvelope.parse(r.body).error.details).toMatchObject({
      what: 'elements_per_document',
    });
    await h.db
      .sql`UPDATE settings SET value = '{"elements_per_document":2000,"ops_per_batch":200,"props_bytes":16384}'::jsonb WHERE key = 'canvas.limits'`;
  });

  it("imports an own upload, and refuses another member's file", async () => {
    const f = randomUUID();
    await h.db.sql`
      INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256, scan_status, moderation_status, exif_stripped, upload_completed_at)
      VALUES (${f}, ${owner.userId}, 'canvas_asset', 'private', ${`files/${f}/x.jpg`}, 'image/jpeg', 10, 1600, 1200, ${'a'.repeat(64)}, 'clean', 'pending', true, now())`;
    const r = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/import`, { source: 'file', file_id: f, x: 10, y: 10 })
          .expect(201)
      ).body,
    );
    expect(r.elements[0]).toMatchObject({ type: 'image', w: 800, h: 600, file_id: f });
    await as(editor.token)
      .post(`/canvas/documents/${doc}/import`, { source: 'file', file_id: f, x: 0, y: 0 })
      .expect(404);
    const [own] = await h.db.sql<{ v: boolean }[]>`SELECT ai_file_is_owned_by_project(${f}) AS v`;
    expect(own!.v).toBe(true);
    // G-14 gap: the same Idempotency-Key places the item once and answers the same element again.
    const key = randomUUID();
    const count = async () =>
      (
        await h.db.sql<
          { n: number }[]
        >`SELECT count(*)::int AS n FROM canvas_elements WHERE document_id = ${doc}`
      )[0]!.n;
    const first = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(
            `/canvas/documents/${doc}/import`,
            { source: 'file', file_id: f, x: 20, y: 20 },
            key,
          )
          .expect(201)
      ).body,
    );
    const n = await count();
    const again = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(
            `/canvas/documents/${doc}/import`,
            { source: 'file', file_id: f, x: 20, y: 20 },
            key,
          )
          .expect(201)
      ).body,
    );
    expect(await count()).toBe(n);
    expect(again.elements.map((e) => e.id)).toEqual(first.elements.map((e) => e.id));
    await as(owner.token)
      .post(
        `/canvas/documents/${doc}/import`,
        { source: 'file', file_id: f, x: 0, y: 0 },
        'not-a-key',
      )
      .expect(400);
  });

  it('G-14 gap: a product card says when its product left the catalogue', async () => {
    const [m] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO catalogue_makers (slug, name) VALUES ('g14-maker', 'G14 Maker') RETURNING id`;
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO catalogue_products (maker_id, slug, name, category) VALUES (${m!.id}, 'g14-bed', 'G14 Bed', 'bed') RETURNING id`;
    const [row] = await h.db.sql<
      { version: number }[]
    >`SELECT version FROM canvas_documents WHERE id = ${doc}`;
    const card = {
      ...shape(),
      type: 'product',
      w: 240,
      h: 320,
      props: { product_id: p!.id, name: 'G14 Bed', maker: 'G14 Maker' },
    };
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: row!.version,
        ops: [{ op: 'create', element: card }],
      })
      .expect(200);
    const before = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(before.notices).toBeUndefined();
    // G-14 gap: a product imported into a project's canvas is listed once in the project's assets.
    await setFlag('features.canvas_interior_tools', true);
    h.settings.invalidate();
    const imported = await as(owner.token).post(
      `/canvas/documents/${doc}/import`,
      { source: 'catalogue_product', product_id: p!.id, x: 0, y: 0 },
      randomUUID(),
    );
    expect(imported.status).toBe(201);
    await as(owner.token)
      .post(
        `/canvas/documents/${doc}/import`,
        { source: 'catalogue_product', product_id: p!.id, x: 40, y: 0 },
        randomUUID(),
      )
      .expect(201);
    const assets = await h.db.sql<{ source_kind: string; provenance: { origin: string } }[]>`
      SELECT source_kind, provenance FROM project_assets WHERE catalogue_product_id = ${p!.id} AND deleted_at IS NULL`;
    expect(assets).toEqual([
      {
        source_kind: 'catalogue',
        provenance: { origin: 'canvas_import', canvas_document_id: doc, linked_by: 'member' },
      },
    ]);
    await h.db.sql`UPDATE catalogue_products SET status = 'retired' WHERE id = ${p!.id}`;
    const after = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(after.notices).toContainEqual({ element_id: card.id, reason: 'product_retired' });
    expect(after.notices!.every((n) => n.reason === 'product_retired')).toBe(true);
  });

  it("an editor's deletions write one audit row per batch", async () => {
    const [row] = await h.db.sql<
      { version: number }[]
    >`SELECT version FROM canvas_documents WHERE id = ${doc}`;
    const version = row!.version;
    await as(editor.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: version,
        ops: [{ op: 'delete', id: el.id }],
      })
      .expect(200);
    const audit = await h.db.sql<
      { action: string }[]
    >`SELECT action FROM audit_log WHERE entity_id = ${doc}`;
    expect(audit.map((a) => a.action)).toEqual(['canvas.elements_delete']);
  });
});

describe('hidden layers', () => {
  it('hides by an update op for every reader, then shows again; a shown element carries no hidden field', async () => {
    const doc = CanvasDocument.parse(
      (
        await as(owner.token)
          .post('/canvas/documents', { title: 'Hide', home_project_id: projectId }, randomUUID())
          .expect(201)
      ).body,
    ).id;
    const el = shape();
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 1,
        ops: [{ op: 'create', element: el }],
      })
      .expect(200);
    const before = CanvasDocumentFull.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(before.elements[0]).not.toHaveProperty('hidden');
    const v = before.document.version;
    const hid = CanvasOpResult.parse(
      (
        await as(editor.token)
          .post(`/canvas/documents/${doc}/ops`, {
            base_version: v,
            ops: [{ op: 'update', id: el.id, fields: { hidden: true } }],
          })
          .expect(200)
      ).body,
    );
    expect(hid.elements[0]).toMatchObject({ id: el.id, hidden: true });
    const read = CanvasDocumentFull.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(read.elements.find((e) => e.id === el.id)).toMatchObject({ hidden: true });
    // A stale batch hiding again clashes on the hidden field, like any other field.
    const clash = await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: v,
        ops: [{ op: 'update', id: el.id, fields: { hidden: false } }],
      })
      .expect(409);
    expect(ErrorEnvelope.parse(clash.body).error.details).toMatchObject({
      conflicts: [{ id: el.id, field: 'hidden' }],
    });
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: hid.version,
        ops: [{ op: 'update', id: el.id, fields: { hidden: false } }],
      })
      .expect(200);
    const shown = CanvasDocumentFull.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    );
    expect(shown.elements.find((e) => e.id === el.id)).not.toHaveProperty('hidden');
    // Created hidden, kept hidden.
    const h2 = shape({ hidden: true });
    const r2 = CanvasOpResult.parse(
      (
        await as(editor.token)
          .post(`/canvas/documents/${doc}/ops`, {
            base_version: shown.document.version,
            ops: [{ op: 'create', element: h2 }],
          })
          .expect(200)
      ).body,
    );
    expect(r2.elements.find((e) => e.id === h2.id)).toMatchObject({ hidden: true });
  });
});

describe('W0.03: every new canvas belongs to a project (AC-09)', () => {
  it('refuses a create without home_project_id with a validation error and writes nothing', async () => {
    const [before] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM canvas_documents WHERE owner_user_id = ${viewer.userId}`;
    const r = await as(viewer.token)
      .post('/canvas/documents', { title: 'Mine' }, randomUUID())
      .expect(400);
    expect(codeOf(r.body)).toBe('VALIDATION_FAILED');
    const [after] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM canvas_documents WHERE owner_user_id = ${viewer.userId}`;
    expect(after!.n).toBe(before!.n);
    void ProjectMember;
  });

  it('a viewer cannot create a canvas in the project; a stranger gets 404', async () => {
    for (const who of [viewer, stranger]) {
      const r = await as(who.token)
        .post('/canvas/documents', { title: 'Nope', home_project_id: projectId }, randomUUID())
        .expect(404);
      expect(codeOf(r.body)).toBe('PROJECT_NOT_FOUND');
    }
  });
});
