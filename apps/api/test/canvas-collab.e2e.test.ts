import { randomUUID } from 'node:crypto';
import {
  CanvasDocument,
  CanvasExport,
  CanvasShareCreated,
  CanvasThread,
  CanvasThreadList,
  CanvasVersion,
  CanvasVersionList,
  CanvasVersionRestored,
  ErrorEnvelope,
  HomeProjectDetail,
  SharedCanvas,
  SpineProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-15: canvas versions, comments, exports and share links on the real AppModule, with the role
 * matrix (owner, editor, commenter, viewer, stranger): viewers read, commenters comment, editors save,
 * restore and export, the owner shares. Restore makes a new version; links are hashed, expire and
 * revoke with the same answer as an unknown token; a viewer link shows no import ids.
 */
let h: Harness;
type Who = { token: string; userId: string };
let owner: Who;
let editor: Who;
let commenter: Who;
let viewer: Who;
let stranger: Who;
let projectId: string;
let doc: string;
const PREFIX = '97542';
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
const anon = { get: (p: string) => request(server()).get(`/api/v1${p}`) };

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
const version = async () =>
  (
    await h.db.sql<{ version: number }[]>`SELECT version FROM canvas_documents WHERE id = ${doc}`
  )[0]!.version;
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

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  editor = await make('Ravi Kumar', 'professional');
  commenter = await make('Meera Iyer', 'homeowner');
  await h.valkey.flushdb();
  viewer = await make('Kabir Das', 'homeowner');
  stranger = await make('Neha Jain', 'homeowner');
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
  doc = CanvasDocument.parse(
    (
      await as(owner.token)
        .post(
          '/canvas/documents',
          { title: 'Living room', home_project_id: projectId },
          randomUUID(),
        )
        .expect(201)
    ).body,
  ).id;
});
afterAll(async () => {
  await h?.close();
});

describe('switches', () => {
  it('each feature answers 404 FEATURE_OFF while its switch is off', async () => {
    await setFlag('features.canvas_comments', false);
    expect(
      codeOf((await as(owner.token).get(`/canvas/documents/${doc}/threads`).expect(404)).body),
    ).toBe('FEATURE_OFF');
    await setFlag('features.canvas_comments', true);
    await setFlag('features.canvas_sharing', false);
    expect(
      codeOf((await as(owner.token).get(`/canvas/documents/${doc}/versions`).expect(404)).body),
    ).toBe('FEATURE_OFF');
    await setFlag('features.canvas_sharing', true);
    await setFlag('features.canvas_export', false);
    expect(
      codeOf(
        (
          await as(owner.token)
            .post(`/canvas/documents/${doc}/exports`, { format: 'png', scope: { kind: 'board' } })
            .expect(404)
        ).body,
      ),
    ).toBe('FEATURE_OFF');
    await setFlag('features.canvas_export', true);
  });
});

describe('versions', () => {
  let first: string;
  it('an editor saves; a commenter and viewer cannot; everyone on the canvas lists; a stranger cannot', async () => {
    first = shape().id;
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: await version(),
        ops: [{ op: 'create', element: { ...shape(), id: first } }],
      })
      .expect(200);
    const v = CanvasVersion.parse(
      (
        await as(editor.token)
          .post(`/canvas/documents/${doc}/versions`, { label: 'First idea' })
          .expect(201)
      ).body,
    );
    expect(v).toMatchObject({
      number: 1,
      label: 'First idea',
      element_count: 1,
      made_by_name: 'Ravi',
    });
    await as(commenter.token).post(`/canvas/documents/${doc}/versions`, {}).expect(404);
    await as(viewer.token).post(`/canvas/documents/${doc}/versions`, {}).expect(404);
    expect(
      CanvasVersionList.parse(
        (await as(viewer.token).get(`/canvas/documents/${doc}/versions`).expect(200)).body,
      ).data,
    ).toHaveLength(1);
    await as(stranger.token).get(`/canvas/documents/${doc}/versions`).expect(404);
  });

  it('restore makes a new version and a new document version; history stays', async () => {
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: await version(),
        ops: [
          { op: 'delete', id: first },
          { op: 'create', element: shape({ x: 300 }) },
          { op: 'create', element: shape({ x: 600 }) },
        ],
      })
      .expect(200);
    const before = await version();
    const r = CanvasVersionRestored.parse(
      (await as(editor.token).post(`/canvas/documents/${doc}/versions/1/restore`).expect(200)).body,
    );
    expect(r.version).toBe(before + 1);
    expect(r.elements).toHaveLength(1);
    expect(r.saved).toMatchObject({ number: 2, restored_from: 1, element_count: 1 });
    expect(
      CanvasVersionList.parse(
        (await as(owner.token).get(`/canvas/documents/${doc}/versions`).expect(200)).body,
      ).data.map((v) => v.number),
    ).toEqual([2, 1]);
    expect(
      codeOf(
        (await as(owner.token).post(`/canvas/documents/${doc}/versions/9/restore`).expect(404))
          .body,
      ),
    ).toBe('CANVAS_VERSION_NOT_FOUND');
    await as(viewer.token).post(`/canvas/documents/${doc}/versions/1/restore`).expect(404);
  });
});

describe('comments', () => {
  let thread: CanvasThread;
  it('a commenter starts a thread with a mention; a viewer gets CANVAS_COMMENT_NOT_ALLOWED; a stranger NOT_FOUND', async () => {
    thread = CanvasThread.parse(
      (
        await as(commenter.token)
          .post(`/canvas/documents/${doc}/threads`, {
            anchor: { kind: 'point', x: 10, y: 20 },
            body: 'Lighter grout here?',
            mentions: [editor.userId],
          })
          .expect(201)
      ).body,
    );
    expect(thread.comments[0]).toMatchObject({
      body: 'Lighter grout here?',
      author_name: 'Meera',
      mine: true,
      mentions: [{ user_id: editor.userId, name: 'Ravi' }],
    });
    expect(
      codeOf(
        (
          await as(viewer.token)
            .post(`/canvas/documents/${doc}/threads`, {
              anchor: { kind: 'point', x: 0, y: 0 },
              body: 'Hi',
            })
            .expect(403)
        ).body,
      ),
    ).toBe('CANVAS_COMMENT_NOT_ALLOWED');
    await as(stranger.token)
      .post(`/canvas/documents/${doc}/threads`, {
        anchor: { kind: 'point', x: 0, y: 0 },
        body: 'Hi',
      })
      .expect(404);
    await as(commenter.token)
      .post(`/canvas/documents/${doc}/threads`, {
        anchor: { kind: 'point', x: 0, y: 0 },
        body: 'Hi',
        mentions: [stranger.userId],
      })
      .expect(400);
    const notes = await h.db.sql<
      { user_id: string }[]
    >`SELECT user_id FROM notifications WHERE dedupe_key LIKE ${`canvascomment:${thread.comments[0]!.id}:%`} ORDER BY user_id`;
    expect(notes.map((n) => n.user_id).sort()).toEqual([editor.userId, owner.userId].sort());
  });

  it('replies, edits own, resolve and reopen, read markers; the owner removes a comment (audited)', async () => {
    const t = CanvasThread.parse(
      (
        await as(editor.token)
          .post(`/canvas/threads/${thread.id}/comments`, { body: 'Yes, a shade lighter.' })
          .expect(201)
      ).body,
    );
    expect(t.comments).toHaveLength(2);
    const mine = t.comments[1]!;
    await as(commenter.token)
      .patch(`/canvas/comments/${mine.id}`, { body: 'Not mine' })
      .expect(404);
    expect(
      CanvasThread.parse(
        (
          await as(editor.token)
            .patch(`/canvas/comments/${mine.id}`, { body: 'Yes, two shades lighter.' })
            .expect(200)
        ).body,
      ).comments[1]!.edited_at,
    ).not.toBeNull();
    const list = CanvasThreadList.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}/threads`).expect(200)).body,
    );
    expect(list.unread_count).toBe(1);
    await as(owner.token).post(`/canvas/documents/${doc}/threads/read`).expect(204);
    expect(
      CanvasThreadList.parse(
        (await as(owner.token).get(`/canvas/documents/${doc}/threads`).expect(200)).body,
      ).unread_count,
    ).toBe(0);
    expect(
      CanvasThread.parse(
        (
          await as(commenter.token)
            .post(`/canvas/threads/${thread.id}/resolve`, { resolved: true })
            .expect(200)
        ).body,
      ).resolved_at,
    ).not.toBeNull();
    expect(
      CanvasThread.parse(
        (
          await as(owner.token)
            .post(`/canvas/threads/${thread.id}/resolve`, { resolved: false })
            .expect(200)
        ).body,
      ).resolved_at,
    ).toBeNull();
    await as(viewer.token)
      .post(`/canvas/threads/${thread.id}/resolve`, { resolved: true })
      .expect(403);
    await as(owner.token).del(`/canvas/comments/${mine.id}`).expect(204);
    const after = CanvasThreadList.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}/threads`).expect(200)).body,
    );
    expect(after.data[0]!.comments[1]).toMatchObject({ body: null, mentions: [] });
    const audit = await h.db.sql<
      { action: string }[]
    >`SELECT action FROM audit_log WHERE entity_id = ${doc} AND action = 'canvas.comment_removed'`;
    expect(audit).toHaveLength(1);
  });

  it('a thread on an element keeps its place when the element goes', async () => {
    const el = shape({ x: 900 });
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: await version(),
        ops: [{ op: 'create', element: el }],
      })
      .expect(200);
    const t = CanvasThread.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/threads`, {
            anchor: { kind: 'element', element_id: el.id },
            body: 'Move left',
          })
          .expect(201)
      ).body,
    );
    expect(t).toMatchObject({ anchor_kind: 'element', orphaned: false, x: 1000, y: 0 });
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: await version(),
        ops: [{ op: 'delete', id: el.id }],
      })
      .expect(200);
    const list = CanvasThreadList.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}/threads`).expect(200)).body,
    );
    expect(list.data.find((x) => x.id === t.id)).toMatchObject({ orphaned: true, x: 1000 });
  });
});

describe('exports', () => {
  it('an editor queues one export; a second is CANVAS_EXPORT_ACTIVE; viewers cannot; only the requester reads it; cancel', async () => {
    const e = CanvasExport.parse(
      (
        await as(editor.token)
          .post(`/canvas/documents/${doc}/exports`, {
            format: 'pdf',
            scope: { kind: 'board' },
            save_to_project: true,
          })
          .expect(202)
      ).body,
    );
    expect(e).toMatchObject({ status: 'queued', format: 'pdf', download_url: null });
    expect(
      codeOf(
        (
          await as(owner.token)
            .post(`/canvas/documents/${doc}/exports`, { format: 'png', scope: { kind: 'board' } })
            .expect(409)
        ).body,
      ),
    ).toBe('CANVAS_EXPORT_ACTIVE');
    await as(viewer.token)
      .post(`/canvas/documents/${doc}/exports`, { format: 'png', scope: { kind: 'board' } })
      .expect(404);
    await as(owner.token).get(`/canvas/exports/${e.id}`).expect(404);
    const cancelled = CanvasExport.parse(
      (await as(editor.token).post(`/canvas/exports/${e.id}/cancel`).expect(200)).body,
    );
    expect(cancelled.status).toBe('cancelled');
    await as(owner.token)
      .post(`/canvas/documents/${doc}/exports`, {
        format: 'png',
        scope: { kind: 'frames', ids: [randomUUID()] },
      })
      .expect(400);
  });
});

describe('share links', () => {
  let link: CanvasShareCreated;
  it('only the owner makes links; the token is shown once and stored hashed; the viewer reads without import ids', async () => {
    await as(editor.token).post(`/canvas/documents/${doc}/shares`, { role: 'viewer' }).expect(404);
    link = CanvasShareCreated.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/shares`, { role: 'viewer', expires_in_days: 7 })
          .expect(201)
      ).body,
    );
    const [row] = await h.db.sql<
      { token_hash: string }[]
    >`SELECT token_hash FROM canvas_shares WHERE id = ${link.id}`;
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.token_hash).not.toContain(link.token);
    await h.db
      .sql`UPDATE canvas_elements SET props = props || '{"source":{"kind":"upload","id":"00000000-0000-4000-8000-000000000001"}}'::jsonb WHERE document_id = ${doc}`;
    const s = SharedCanvas.parse((await anon.get(`/shared/canvas/${link.token}`).expect(200)).body);
    expect(s).toMatchObject({ title: 'Living room', role: 'viewer', threads: null });
    expect(s.elements.every((e) => !('source' in e.props))).toBe(true);
    // Hidden layers, and what sits inside a hidden group, are not served to the shared viewer.
    const [g] = await h.db.sql<{ id: string }[]>`
      INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, props, hidden, created_by)
      VALUES (${doc}, 'group', 50, 0, 0, 10, 10, '{}'::jsonb, true, ${owner.userId}) RETURNING id`;
    const [k] = await h.db.sql<{ id: string }[]>`
      INSERT INTO canvas_elements (document_id, parent_id, type, z, x, y, w, h, props, created_by)
      VALUES (${doc}, ${g!.id}, 'shape', 1, 0, 0, 10, 10, '{"shape":"rectangle"}'::jsonb, ${owner.userId}) RETURNING id`;
    const s2 = SharedCanvas.parse(
      (await anon.get(`/shared/canvas/${link.token}`).expect(200)).body,
    );
    expect(s2.elements.map((e) => e.id)).toEqual(expect.not.arrayContaining([g!.id, k!.id]));
    expect(s2.elements).toHaveLength(s.elements.length);
    await h.db.sql`DELETE FROM canvas_elements WHERE id IN (${k!.id}, ${g!.id})`;
    await as(stranger.token)
      .post(`/shared/canvas/${link.token}/threads`, {
        anchor: { kind: 'point', x: 0, y: 0 },
        body: 'Hi',
      })
      .expect(403);
  });

  it('a comment link shows threads and lets a signed-in member comment; revoked, expired and unknown links read the same', async () => {
    const c = CanvasShareCreated.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/shares`, { role: 'commenter' })
          .expect(201)
      ).body,
    );
    const s = SharedCanvas.parse((await anon.get(`/shared/canvas/${c.token}`).expect(200)).body);
    expect(s.threads?.length).toBeGreaterThan(0);
    await as(stranger.token)
      .post(`/shared/canvas/${c.token}/threads`, {
        anchor: { kind: 'point', x: 5, y: 5 },
        body: 'Lovely colours',
      })
      .expect(201);
    await as(owner.token).del(`/canvas/shares/${link.id}`).expect(204);
    expect(codeOf((await anon.get(`/shared/canvas/${link.token}`).expect(404)).body)).toBe(
      'CANVAS_SHARE_REVOKED',
    );
    await h.db
      .sql`UPDATE canvas_shares SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = ${c.id}`;
    expect(codeOf((await anon.get(`/shared/canvas/${c.token}`).expect(404)).body)).toBe(
      'CANVAS_SHARE_REVOKED',
    );
    expect(
      codeOf((await anon.get('/shared/canvas/not-a-real-token-at-all').expect(404)).body),
    ).toBe('CANVAS_SHARE_REVOKED');
    const audit = await h.db.sql<
      { action: string }[]
    >`SELECT action FROM audit_log WHERE entity_id = ${doc} AND action LIKE 'canvas.share_%' ORDER BY created_at`;
    expect(audit.map((a) => a.action)).toEqual([
      'canvas.share_created',
      'canvas.share_created',
      'canvas.share_revoked',
    ]);
  });
});

// Last, so the share audit expectations above are unchanged.
describe('W0.02 shared files', () => {
  it('FD-02 (register 2) share link refuses hidden element: a hidden image, an image in a hidden group and an unreferenced file are 404; a visible image is served', async () => {
    const file = async (): Promise<string> => {
      const f = randomUUID();
      await h.db.sql`
        INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256, scan_status, moderation_status, exif_stripped, upload_completed_at, variants)
        VALUES (${f}, ${owner.userId}, 'canvas_asset'::file_purpose, 'private', ${`files/${f}/x.jpg`}, 'image/jpeg', 10, 1200, 900, ${'b'.repeat(64)}, 'clean', 'pending', true, now(),
                ${JSON.stringify({ display: `files/${f}/display.jpg`, thumb: `files/${f}/thumb.jpg` })}::jsonb)`;
      return f;
    };
    const image = async (f: string, o: { hidden?: boolean; parent?: string } = {}) => {
      const [e] = await h.db.sql<{ id: string }[]>`
        INSERT INTO canvas_elements (document_id, parent_id, type, z, x, y, w, h, props, file_id, hidden, created_by)
        VALUES (${doc}, ${o.parent ?? null}, 'image', 60, 0, 0, 10, 10, ${JSON.stringify({ file_id: f })}::jsonb,
                ${f}, ${o.hidden ?? false}, ${owner.userId}) RETURNING id`;
      return e!.id;
    };
    const [visible, hidden, nested, loose, otherDocFile] = [
      await file(),
      await file(),
      await file(),
      await file(),
      await file(),
    ];
    const made = [await image(visible), await image(hidden, { hidden: true })];
    const [g] = await h.db.sql<{ id: string }[]>`
      INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, props, hidden, created_by)
      VALUES (${doc}, 'group', 61, 0, 0, 10, 10, '{}'::jsonb, true, ${owner.userId}) RETURNING id`;
    made.push(g!.id, await image(nested, { parent: g!.id }));
    // A file on another document of the owner: a guessed id through this link reveals nothing.
    const other = CanvasDocument.parse(
      (
        await as(owner.token)
          // W0.03: a canvas is always made in a home project.
          .post('/canvas/documents', { title: 'Other', home_project_id: projectId }, randomUUID())
          .expect(201)
      ).body,
    ).id;
    await h.db.sql`
      INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, props, file_id, created_by)
      VALUES (${other}, 'image', 1, 0, 0, 10, 10, ${JSON.stringify({ file_id: otherDocFile })}::jsonb,
              ${otherDocFile}, ${owner.userId})`;
    const s = CanvasShareCreated.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/shares`, { role: 'viewer' })
          .expect(201)
      ).body,
    );
    try {
      const at = (f: string) => anon.get(`/shared/canvas/${s.token}/files/${f}?variant=thumb`);
      const ok = await at(visible).expect(302);
      expect(ok.headers.location).toBeTruthy();
      const unknown = await at(randomUUID()).expect(404);
      for (const f of [hidden, nested, loose, otherDocFile]) {
        const res = await at(f).expect(404);
        expect(res.headers.location).toBeUndefined();
        const e = ErrorEnvelope.parse(res.body).error;
        const u = ErrorEnvelope.parse(unknown.body).error;
        expect([e.code, e.message]).toEqual([u.code, u.message]);
      }
    } finally {
      await h.db.sql`DELETE FROM canvas_elements WHERE id IN ${h.db.sql([...made])}`;
      await as(owner.token).del(`/canvas/shares/${s.id}`).expect(204);
    }
  });
});
