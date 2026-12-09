import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  CanvasDocument,
  ErrorEnvelope,
  HomeProjectDetail,
  RealtimeDocumentLoad,
  RealtimeTicket,
  SpineProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-16: realtime tickets (owner and editor get edit, viewer gets read, a stranger nothing; the
 * signature checks with the shared secret; the expiry is the setting) and the two internal routes the
 * service calls (refused without its token; a save goes through the canvas write path as the member
 * and stores the Yjs state; a removed member's save is refused).
 */
const SECRET = randomBytes(32).toString('base64');
process.env.REALTIME_SECRET = SECRET;
process.env.REALTIME_PUBLIC_URL = 'ws://127.0.0.1:1234';

let h: Harness;
type Who = { token: string; userId: string };
let owner: Who;
let editor: Who;
let viewer: Who;
let stranger: Who;
let projectId: string;
let doc: string;
const PREFIX = '97543';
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
  del: (p: string) => request(server()).delete(`/api/v1${p}`).set(bearer(t)),
});
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const sign = (payload: object) => {
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(createHmac('sha256', Buffer.from(SECRET, 'base64')).update(body).digest())}`;
};
const service = () =>
  `Realtime ${sign({ v: 1, s: 'realtime', exp: Math.floor(Date.now() / 1000) + 60 })}`;
const verify = (t: string) => {
  const [body, sig] = t.split('.');
  expect(b64(createHmac('sha256', Buffer.from(SECRET, 'base64')).update(body!).digest())).toBe(sig);
  return JSON.parse(Buffer.from(body!, 'base64url').toString()) as Record<string, unknown>;
};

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
  h = await createHarness({ valkeyDb: 11 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  editor = await make('Ravi Kumar', 'professional');
  viewer = await make('Kabir Das', 'homeowner');
  await h.valkey.flushdb();
  stranger = await make('Neha Jain', 'homeowner');
  for (const f of ['plan_studio', 'project_spine', 'canvas_web', 'canvas_realtime'])
    await setFlag(`features.${f}`, true);
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(editor, 'editor', 1);
  await join(viewer, 'viewer', 2);
  doc = CanvasDocument.parse(
    (
      await as(owner.token)
        .post('/canvas/documents', { title: 'Live room', home_project_id: projectId }, randomUUID())
        .expect(201)
    ).body,
  ).id;
});
afterAll(async () => {
  await h?.close();
  delete process.env.REALTIME_SECRET;
  delete process.env.REALTIME_PUBLIC_URL;
});

describe('tickets', () => {
  it('off answers FEATURE_OFF', async () => {
    await setFlag('features.canvas_realtime', false);
    expect(
      codeOf(
        (await as(owner.token).post('/realtime/tickets', { document_id: doc }).expect(404)).body,
      ),
    ).toBe('FEATURE_OFF');
    await setFlag('features.canvas_realtime', true);
  });

  it('owner and editor get edit tickets, a viewer a read ticket, a stranger nothing', async () => {
    const t = RealtimeTicket.parse(
      (await as(editor.token).post('/realtime/tickets', { document_id: doc }).expect(201)).body,
    );
    expect(t).toMatchObject({
      access: 'edit',
      url: 'ws://127.0.0.1:1234',
      name: 'Ravi',
      fallback_after_seconds: 5,
    });
    const p = verify(t.ticket);
    expect(p).toMatchObject({ v: 1, u: editor.userId, d: doc, a: 'edit', n: 'Ravi' });
    expect(Number(p.exp) - Math.floor(Date.now() / 1000)).toBeGreaterThan(100);
    expect(Number(p.exp) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(120);
    expect(
      RealtimeTicket.parse(
        (await as(owner.token).post('/realtime/tickets', { document_id: doc }).expect(201)).body,
      ).access,
    ).toBe('edit');
    expect(
      RealtimeTicket.parse(
        (await as(viewer.token).post('/realtime/tickets', { document_id: doc }).expect(201)).body,
      ).access,
    ).toBe('read');
    await as(stranger.token).post('/realtime/tickets', { document_id: doc }).expect(404);
  });
});

describe('the service routes', () => {
  it('refuse a caller without the service token, or with an expired one', async () => {
    await request(server()).get(`/api/v1/internal/realtime/canvas/${doc}`).expect(404);
    await request(server())
      .get(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', `Bearer ${owner.token}`)
      .expect(404);
    const old = `Realtime ${sign({ v: 1, s: 'realtime', exp: Math.floor(Date.now() / 1000) - 1 })}`;
    await request(server())
      .get(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', old)
      .expect(404);
    // MVP-T32.01: a member's own live edit ticket is signed with the same secret but is not the
    // service token, so it cannot load a document directly (store shares the same check).
    const mine = RealtimeTicket.parse(
      (await as(owner.token).post('/realtime/tickets', { document_id: doc }).expect(201)).body,
    );
    await request(server())
      .get(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', `Realtime ${mine.ticket}`)
      .expect(404);
  });

  it('a save goes through the canvas write path as the member and keeps the state; load returns it while it matches', async () => {
    const el = {
      id: randomUUID(),
      type: 'sticky',
      parent_id: null,
      z: 1,
      x: 10,
      y: 20,
      w: 200,
      h: 200,
      rotation: 0,
      props: { text: 'Live' },
      locked: false,
    };
    const state = Buffer.from([1, 2, 3, 4]).toString('base64');
    const r = await request(server())
      .post(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', service())
      .send({
        user_id: editor.userId,
        base_version: 1,
        ops: [{ op: 'create', element: el }],
        ydoc_state: state,
      })
      .expect(200);
    expect(r.body).toEqual({ version: 2, merged: false });
    const [row] = await h.db.sql<
      { created_by: string }[]
    >`SELECT created_by FROM canvas_elements WHERE id = ${el.id}`;
    expect(row!.created_by).toBe(editor.userId);
    const l = RealtimeDocumentLoad.parse(
      (
        await request(server())
          .get(`/api/v1/internal/realtime/canvas/${doc}`)
          .set('authorization', service())
          .expect(200)
      ).body,
    );
    expect(l).toMatchObject({ version: 2, ydoc_state: state });
    expect(l.elements).toHaveLength(1);
    // A save from outside the live session moves the version: the stale state is no longer offered.
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: 2,
        ops: [{ op: 'update', id: el.id, fields: { x: 50 } }],
      })
      .expect(200);
    const l2 = RealtimeDocumentLoad.parse(
      (
        await request(server())
          .get(`/api/v1/internal/realtime/canvas/${doc}`)
          .set('authorization', service())
          .expect(200)
      ).body,
    );
    expect(l2.ydoc_state).toBeNull();
    // A clash on the same field: the live document wins.
    const c = await request(server())
      .post(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', service())
      .send({
        user_id: editor.userId,
        base_version: 2,
        ops: [{ op: 'update', id: el.id, fields: { x: 70 } }],
        ydoc_state: state,
      })
      .expect(200);
    expect(c.body.merged).toBe(true);
    const [after] = await h.db.sql<
      { x: number }[]
    >`SELECT x FROM canvas_elements WHERE id = ${el.id}`;
    expect(after!.x).toBe(70);
  });

  it("a viewer's or a removed member's save is refused", async () => {
    const op = { op: 'update', id: randomUUID(), fields: { x: 1 } };
    await request(server())
      .post(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', service())
      .send({ user_id: viewer.userId, base_version: 3, ops: [op], ydoc_state: 'AA==' })
      .expect(404);
    await request(server())
      .post(`/api/v1/internal/realtime/canvas/${doc}`)
      .set('authorization', service())
      .send({ user_id: stranger.userId, base_version: 3, ops: [], ydoc_state: 'AA==' })
      .expect(404);
  });
});
