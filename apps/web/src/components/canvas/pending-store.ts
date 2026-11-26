import type { CanvasOp } from '@tatva/contracts';
import { scene } from '@tatva/core';
import type { DocState } from './doc-state';

/**
 * G-13 gap close: changes not yet saved are kept on this device (IndexedDB, one record per canvas)
 * so they survive a reload. The record holds the ops in flight and the ops waiting, in order, and
 * the document version they were made against. It is cleared when both lists are empty. Every access
 * is wrapped: where IndexedDB is missing, blocked or fails, the editor carries on as before (changes
 * last while the tab is open).
 */
export const PENDING_DB = 'tatva-canvas';
export const PENDING_STORE = 'pending';

export interface PendingRecord {
  doc_id: string;
  base_version: number;
  ops: CanvasOp[];
  saved_at: string;
}

type Factory = Pick<IDBFactory, 'open'>;
const factory = (): Factory | null => {
  try {
    return typeof indexedDB === 'undefined' ? null : indexedDB;
  } catch {
    return null;
  }
};

function open(f: Factory | null): Promise<IDBDatabase | null> {
  if (!f) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = f.open(PENDING_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(PENDING_STORE))
          req.result.createObjectStore(PENDING_STORE, { keyPath: 'doc_id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function run<T>(
  f: Factory | null,
  mode: IDBTransactionMode,
  act: (s: IDBObjectStore) => IDBRequest | null,
): Promise<T | null> {
  return open(f).then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const tx = db.transaction(PENDING_STORE, mode);
          const req = act(tx.objectStore(PENDING_STORE));
          tx.oncomplete = () => {
            db.close();
            resolve(req ? ((req.result as T) ?? null) : null);
          };
          tx.onerror = () => {
            db.close();
            resolve(null);
          };
          tx.onabort = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      }),
  );
}

export function readPending(docId: string, f: Factory | null = factory()) {
  return run<PendingRecord>(f, 'readonly', (s) => s.get(docId)).catch(() => null);
}

export function writePending(rec: PendingRecord, f: Factory | null = factory()) {
  return run<unknown>(f, 'readwrite', (s) => s.put(rec)).catch(() => null);
}

export function clearPending(docId: string, f: Factory | null = factory()) {
  return run<unknown>(f, 'readwrite', (s) => s.delete(docId)).catch(() => null);
}

/** What to keep for a state: the ops in flight then the waiting ones, or null when nothing is unsaved. */
export function recordFor(docId: string, s: DocState, now = new Date()): PendingRecord | null {
  const ops = [...s.sending, ...s.pending];
  if (!ops.length) return null;
  return { doc_id: docId, base_version: s.version, ops, saved_at: now.toISOString() };
}

/**
 * Whether to offer "Restore unsaved changes": only when the kept ops were made against the version the
 * server still has (or a later one). If the server moved on, the ops may already have landed.
 */
export const shouldOffer = (rec: PendingRecord | null, serverVersion: number) =>
  !!rec && rec.ops.length > 0 && rec.base_version >= serverVersion;

/** Lays the kept ops over the loaded state; null when they no longer fit the scene. */
export function restore(s: DocState, rec: PendingRecord): DocState | null {
  try {
    const sc = scene.applyOps(s.scene, rec.ops);
    return { ...s, scene: sc, pending: [...rec.ops, ...s.pending], status: 'unsaved' };
  } catch {
    return null;
  }
}

/**
 * Keeps the record in step with the state, one write at a time in order (so a late write never lands
 * after a clear). Unchanged lists are skipped.
 */
export function pendingWriter(docId: string, f: Factory | null = factory()) {
  let chain: Promise<unknown> = Promise.resolve();
  let last: { version: number; sending: unknown; pending: unknown } | null = null;
  return (s: DocState): Promise<unknown> => {
    if (
      last &&
      last.version === s.version &&
      last.sending === s.sending &&
      last.pending === s.pending
    )
      return chain;
    last = { version: s.version, sending: s.sending, pending: s.pending };
    const rec = recordFor(docId, s);
    chain = chain.then(() => (rec ? writePending(rec, f) : clearPending(docId, f)));
    return chain;
  };
}
