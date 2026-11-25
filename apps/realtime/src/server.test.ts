import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { scene } from '@tatva/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { ApiElement, ApiPort } from './api.js';
import { createRealtimeServer } from './server.js';
import { signToken } from './token.js';

/**
 * G-16: the realtime relay with two in-process clients and an in-memory API: no ticket is refused, a
 * wrong-canvas ticket is refused, edits reach the other client, a viewer's edits are dropped, saves go
 * through the API as G-13 ops (and the rows then match the live document), an oversize message closes
 * the connection, and memory and message sizes are measured.
 */
const secret = randomBytes(32).toString('base64');
const DOC = '00000000-0000-4000-8000-0000000ce001';
const OWNER = '00000000-0000-4000-8000-0000000ce101';
const VIEWER = '00000000-0000-4000-8000-0000000ce102';

const BIG = '00000000-0000-4000-8000-0000000ce002';
const bigRows: ApiElement[] = Array.from({ length: 2000 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  type: i % 2 ? 'sticky' : 'shape',
  parent_id: null,
  z: i,
  x: (i % 50) * 220,
  y: Math.floor(i / 50) * 220,
  w: 200,
  h: 160,
  rotation: 0,
  props: i % 2 ? { text: `Note ${i}` } : { shape: 'rectangle', fill: 'sage' },
  locked: false,
  version: 1,
  file_id: null,
}));
const rows = new Map<string, ApiElement>([
  [
    '00000000-0000-4000-8000-0000000ce201',
    {
      id: '00000000-0000-4000-8000-0000000ce201',
      type: 'frame',
      parent_id: null,
      z: 1,
      x: 0,
      y: 0,
      w: 800,
      h: 600,
      rotation: 0,
      props: { name: 'Room' },
      locked: false,
      version: 1,
      file_id: null,
    },
  ],
]);
let version = 3;
const stored: { user_id: string; ops: unknown[] }[] = [];
const api: ApiPort = {
  load: (id) =>
    Promise.resolve(
      id === BIG
        ? { version: 1, ydoc_state: null, elements: bigRows }
        : { version, ydoc_state: null, elements: [...rows.values()] },
    ),
  store: (_id, body) => {
    stored.push({ user_id: body.user_id, ops: body.ops });
    // Apply as the API would (the G-13 write path is covered by the API tests); here, just rows.
    for (const o of body.ops as scene.SceneOp[]) {
      if (o.op === 'create') rows.set(o.element.id, { ...o.element, version: 1, file_id: null });
      if (o.op === 'update') rows.set(o.id, { ...rows.get(o.id)!, ...o.fields });
      if (o.op === 'delete') rows.delete(o.id);
    }
    version += 1;
    return Promise.resolve({ version, merged: false });
  },
};

const log = { info: () => undefined, warn: () => undefined };
let rt: ReturnType<typeof createRealtimeServer>;
let url: string;

const ticket = (user: string, access: 'edit' | 'read', doc = DOC) =>
  signToken(secret, {
    v: 1,
    u: user,
    d: doc,
    a: access,
    n: 'Asha',
    exp: Math.floor(Date.now() / 1000) + 60,
  });
const until = async (ok: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};
function client(token: string, doc = DOC) {
  const document = new Y.Doc();
  const state = { synced: false, failed: false, closed: false };
  const provider = new HocuspocusProvider({
    url,
    name: doc,
    document,
    token,
    onSynced: () => (state.synced = true),
    onAuthenticationFailed: () => (state.failed = true),
    onClose: () => (state.closed = true),
  });
  return { document, provider, state };
}

beforeAll(async () => {
  rt = createRealtimeServer({
    secret,
    api,
    config: {
      maxMessageBytes: 64 * 1024,
      maxConnectionsPerDocument: 5,
      idleDisconnectSeconds: 60,
      origins: [],
      debounceMs: 100,
      maxDebounceMs: 300,
    },
    log,
    port: 0,
  });
  await rt.server.listen();
  url = `ws://127.0.0.1:${(rt.server.httpServer.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await rt?.server.destroy();
});

describe('authentication', () => {
  it('refuses a bad ticket and a ticket for another canvas', async () => {
    const bad = client('not-a-ticket');
    await until(() => bad.state.failed);
    bad.provider.destroy();
    const other = client(ticket(OWNER, 'edit', '00000000-0000-4000-8000-0000000ce999'));
    await until(() => other.state.failed);
    other.provider.destroy();
    expect(rt.counters.refusedTickets).toBe(2);
  });

  it('answers /healthz', async () => {
    const r = await fetch(url.replace('ws://', 'http://') + '/healthz');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
  });
});

describe('live editing', () => {
  it('two editors see each other; a viewer sees changes and cannot make them; saves reach the API as ops', async () => {
    const a = client(ticket(OWNER, 'edit'));
    const b = client(ticket(OWNER, 'edit'));
    const v = client(ticket(VIEWER, 'read'));
    await until(() => a.state.synced && b.state.synced && v.state.synced);
    expect(scene.yDocToElements(b.document)).toHaveLength(1);
    const id = '00000000-0000-4000-8000-0000000ce202';
    const before = process.memoryUsage().heapUsed;
    scene.applyOpsToYDoc(
      a.document,
      [
        {
          op: 'create',
          element: {
            id,
            type: 'sticky',
            parent_id: null,
            z: 2,
            x: 40,
            y: 40,
            w: 200,
            h: 200,
            rotation: 0,
            props: { text: 'Hello' },
            locked: false,
          },
        },
      ],
      'local',
    );
    await until(
      () =>
        scene.yDocToElements(b.document).length === 2 &&
        scene.yDocToElements(v.document).length === 2,
    );
    // The viewer's change is dropped by the server: nobody else sees it, and it is never saved.
    scene.applyOpsToYDoc(v.document, [{ op: 'update', id, fields: { x: 999 } }], 'local');
    scene.applyOpsToYDoc(a.document, [{ op: 'update', id, fields: { y: 77 } }], 'local');
    await until(() => scene.yDocToElements(b.document).find((e) => e.id === id)?.y === 77);
    expect(scene.yDocToElements(b.document).find((e) => e.id === id)?.x).toBe(40);
    await until(() => rows.get(id)?.y === 77);
    expect(rows.get(id)).toMatchObject({ x: 40, y: 77, props: { text: 'Hello' } });
    expect(stored.every((s) => s.user_id === OWNER)).toBe(true);
    // The rows match the live document (acceptance 4).
    const live = scene.yDocToElements(a.document).map(({ version: _v, ...e }) => e);
    for (const e of live)
      expect(rows.get(e.id)).toMatchObject({
        x: e.x,
        y: e.y,
        w: e.w,
        h: e.h,
        z: e.z,
        props: e.props,
      });
    // Measured, not targets: one small update's size and the heap growth for this document and three connections.
    const update = Y.encodeStateAsUpdate(a.document);
    process.stdout.write(
      `G16-MEASURE document-state-bytes=${update.byteLength} heap-growth-bytes=${process.memoryUsage().heapUsed - before}\n`,
    );
    for (const c of [a, b, v]) c.provider.destroy();
  });

  it('closes a connection that sends a message over the cap', async () => {
    const a = client(ticket(OWNER, 'edit'));
    await until(() => a.state.synced);
    scene.applyOpsToYDoc(
      a.document,
      [
        {
          op: 'create',
          element: {
            id: '00000000-0000-4000-8000-0000000ce203',
            type: 'text',
            parent_id: null,
            z: 3,
            x: 0,
            y: 0,
            w: 10,
            h: 10,
            rotation: 0,
            props: { text: 'x'.repeat(100_000) },
            locked: false,
          },
        },
      ],
      'local',
    );
    await until(() => rt.counters.droppedOversize > 0);
    a.provider.destroy();
  });

  it('measures reconnect time after a drop', async () => {
    const a = client(ticket(OWNER, 'edit'));
    await until(() => a.state.synced);
    const t0 = Date.now();
    a.state.synced = false;
    a.state.closed = false;
    a.provider.disconnect();
    await until(() => a.state.closed);
    const t1 = Date.now();
    void a.provider.connect();
    await until(() => a.state.synced);
    process.stdout.write(`G16-MEASURE reconnect-to-synced-ms=${Date.now() - t1}\n`);
    void t0;
    a.provider.destroy();
  });

  it('measures a 2,000-element canvas: state size, heap growth, first sync time', async () => {
    global.gc?.();
    const before = process.memoryUsage().heapUsed;
    const t0 = Date.now();
    const a = client(ticket(OWNER, 'edit', BIG), BIG);
    await until(() => a.state.synced, 10_000);
    const ms = Date.now() - t0;
    expect(scene.yDocToElements(a.document)).toHaveLength(2000);
    const bytes = Y.encodeStateAsUpdate(a.document).byteLength;
    process.stdout.write(
      `G16-MEASURE big-state-bytes=${bytes} big-first-sync-ms=${ms} big-heap-growth-bytes=${process.memoryUsage().heapUsed - before} (server and one client in one process)\n`,
    );
    a.provider.destroy();
  });
});
