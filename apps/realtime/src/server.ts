import { Server, type Document } from '@hocuspocus/server';
import { scene } from '@tatva/core';
import * as Y from 'yjs';
import { ApiError, type ApiPort } from './api.js';
import { verifyToken } from './token.js';

/**
 * G-16 (09_CANVAS sections 9 to 11, D-G-06): the canvas realtime relay. One Yjs document per canvas
 * id. A member connects with a ticket the API signed (user, canvas, edit or read access, first name,
 * expiry); read tickets make the connection read-only, so a viewer's or commenter's edits are dropped
 * by the server. On a debounced save the service diffs the document against what it last saved and
 * sends the G-13 ops through the API (the same write path as the editor's own saves), as the member
 * who last edited; it stores the Yjs state alongside for a fast reload. Presence (name, colour,
 * cursor, selection) rides on Yjs awareness and is never stored.
 */
export interface RealtimeConfig {
  maxMessageBytes: number;
  maxConnectionsPerDocument: number;
  idleDisconnectSeconds: number;
  /** Allowed `Origin` values for the WebSocket upgrade (the web origins). Empty: any (local tests). */
  origins: string[];
  debounceMs?: number;
  maxDebounceMs?: number;
}
export interface Logger {
  info: (o: object, m: string) => void;
  warn: (o: object, m: string) => void;
}
interface Context {
  userId: string;
  documentId: string;
  access: 'edit' | 'read';
  name: string;
}
interface DocState {
  version: number;
  persisted: Map<string, scene.LiveElement>;
  lastEditor: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createRealtimeServer(opts: {
  secret: string;
  api: ApiPort;
  config: RealtimeConfig;
  log: Logger;
  port?: number;
}) {
  const { secret, api, config, log } = opts;
  const docs = new Map<string, DocState>();
  const counters = { refusedTickets: 0, droppedOversize: 0, stores: 0, storeFailures: 0 };

  const server = new Server<Context>({
    name: 'tatva-realtime',
    port: opts.port ?? 0,
    quiet: true,
    stopOnSignals: false,
    timeout: config.idleDisconnectSeconds * 1000,
    debounce: config.debounceMs ?? 1000,
    maxDebounce: config.maxDebounceMs ?? 5000,
    unloadImmediately: false,

    onRequest({ request, response }) {
      if (request.url === '/healthz') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            ok: true,
            documents: server.hocuspocus.getDocumentsCount(),
            connections: server.hocuspocus.getConnectionsCount(),
          }),
        );
        // Hocuspocus stops later hooks and its default answer on a rejection with no error.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject(null);
      }
      return Promise.resolve();
    },

    onUpgrade({ request, socket }) {
      const origin = request.headers.origin ?? '';
      if (config.origins.length && !config.origins.includes(origin)) {
        log.warn({ reason: 'origin' }, 'upgrade refused');
        (socket as { write: (s: string) => void; destroy: () => void }).write(
          'HTTP/1.1 403 Forbidden\r\n\r\n',
        );
        (socket as { destroy: () => void }).destroy();
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject(null);
      }
      return Promise.resolve();
    },

    onAuthenticate({ token, documentName, connectionConfig, instance }) {
      const p = verifyToken(secret, token);
      if (
        !p ||
        p.v !== 1 ||
        p.d !== documentName ||
        typeof p.u !== 'string' ||
        !UUID.test(documentName)
      ) {
        counters.refusedTickets += 1;
        return Promise.reject(new Error('ticket'));
      }
      const open = instance.documents.get(documentName)?.getConnectionsCount() ?? 0;
      if (open >= config.maxConnectionsPerDocument) return Promise.reject(new Error('full'));
      const access = p.a === 'edit' ? 'edit' : 'read';
      connectionConfig.readOnly = access === 'read';
      return Promise.resolve({
        userId: p.u,
        documentId: documentName,
        access,
        name: typeof p.n === 'string' ? p.n : 'Member',
      } satisfies Context);
    },

    async onLoadDocument({ documentName, document }) {
      const d = await api.load(documentName);
      const elements = d.elements.map(toLive);
      if (d.ydoc_state) Y.applyUpdate(document, Buffer.from(d.ydoc_state, 'base64'), 'load');
      else scene.sceneToYDoc(document, elements, 'load');
      docs.set(documentName, {
        version: d.version,
        persisted: scene.byId(elements),
        lastEditor: null,
      });
      return document;
    },

    beforeHandleMessage({ update }) {
      if (update.byteLength > config.maxMessageBytes) {
        counters.droppedOversize += 1;
        log.warn({ bytes: update.byteLength }, 'message over the cap; connection closed');
        return Promise.reject(new Error('too_large'));
      }
      return Promise.resolve();
    },

    onChange({ documentName, context }) {
      const st = docs.get(documentName);
      if (st && context?.access === 'edit') st.lastEditor = context.userId;
      return Promise.resolve();
    },

    async onStoreDocument({ documentName, document }) {
      await store(documentName, document);
    },
  });

  async function store(documentName: string, document: Document | Y.Doc): Promise<void> {
    const st = docs.get(documentName);
    if (!st || !st.lastEditor) return;
    const after = scene.byId(scene.yDocToElements(document).map((e) => toLive({ ...e })));
    const ops = scene.diffScenes(st.persisted, after);
    const state = Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64');
    try {
      const r = await api.store(documentName, {
        user_id: st.lastEditor,
        base_version: st.version,
        ops,
        ydoc_state: state,
      });
      st.version = r.version;
      st.persisted = after;
      counters.stores += 1;
    } catch (e) {
      counters.storeFailures += 1;
      // Never the content: the status only. A refused save (a removed member) stays unsaved and the
      // next save tries again as whoever edits next.
      log.warn({ status: e instanceof ApiError ? e.status : 'error' }, 'realtime save failed');
      if (e instanceof ApiError && e.status === 404) st.lastEditor = null;
    }
  }

  return { server, counters, docs };
}

function toLive(e: Record<string, unknown>): scene.LiveElement {
  return {
    id: String(e.id),
    type: e.type as scene.LiveElement['type'],
    parent_id: (e.parent_id as string | null) ?? null,
    z: Number(e.z ?? 0),
    x: Number(e.x ?? 0),
    y: Number(e.y ?? 0),
    w: Number(e.w ?? 0),
    h: Number(e.h ?? 0),
    rotation: Number(e.rotation ?? 0),
    props: (e.props as Record<string, unknown>) ?? {},
    locked: e.locked === true,
    hidden: e.hidden === true,
    file_id: (e.file_id as string | null) ?? null,
  };
}
