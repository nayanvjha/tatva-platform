/**
 * BF-080 (D-BF-0800, REVIEW): a small promise wrapper over the browser's IndexedDB, with no
 * runtime library. IndexedDB is the browser's own database: it keeps far more than localStorage
 * and can hold files, so an uploaded plan image survives a reload.
 *
 * Database `tatva-plans`, version 1. Every store uses out-of-line keys:
 * - `projects`: plan id to `{ id, name, updated_at, rooms, persisted? }` (never the Simple or Advanced setting).
 * - `plans`: plan id to the plan-2 scene.
 * - `design`: plan id to the plan's conversation entry `{ turns, locks? }` (BF-020, BF-070), the
 *   one home of the turns once moved.
 * - `drafts`: `current` to BF-020's draft `{ id, conversation, requirements, locks?, flow? }`.
 * - `versions`: `[plan id, version id]` to a named version `{ id, label, at, scene }`.
 * - `blobs`: `<plan id>:<level id>` to an uploaded image `{ type, name, bytes }` (an ArrayBuffer,
 *   which every browser can store; a `Blob` is rebuilt on read).
 *
 * Every call gives up after `IDB_TIMEOUT_MS`, so a stuck database never leaves a spinner.
 */
export const DB_NAME = 'tatva-plans';
export const DB_VERSION = 1;
export const STORES = ['projects', 'plans', 'design', 'drafts', 'versions', 'blobs'] as const;
export type StoreName = (typeof STORES)[number];
/** An estimate: long enough for a slow phone, short enough to fall back before people give up. */
export const IDB_TIMEOUT_MS = 5_000;

export type DbKey = string | [string, string];

export interface StoredBlob {
  type: string;
  name: string;
  bytes: ArrayBuffer;
}

export class IdbTimeoutError extends Error {
  constructor() {
    super('The browser database did not answer in time.');
    this.name = 'IdbTimeoutError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new IdbTimeoutError()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/** True when the error is the browser saying its storage is full. */
export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const name = (e as { name?: unknown }).name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

/** The key range of every key that starts with `<plan id>` in a store. */
function planRange(store: StoreName, planId: string): IDBKeyRange {
  return store === 'versions'
    ? IDBKeyRange.bound([planId, ''], [planId, '￿'])
    : IDBKeyRange.bound(`${planId}:`, `${planId}:￿`);
}

export class ProjectDb {
  constructor(
    private readonly db: IDBDatabase,
    private readonly timeoutMs = IDB_TIMEOUT_MS,
  ) {}

  private run<T>(
    store: StoreName,
    access: IDBTransactionMode,
    fn: (s: IDBObjectStore) => IDBRequest<T> | void,
  ): Promise<T | undefined> {
    const work = (async () => {
      const tx = this.db.transaction(store, access);
      const req = fn(tx.objectStore(store));
      const finished = done(tx);
      // A failed request also fails the transaction; the request's error is the one reported.
      finished.catch(() => undefined);
      const value = req ? await result(req) : undefined;
      await finished;
      return value;
    })();
    return withTimeout(work, this.timeoutMs);
  }

  async get<T>(store: StoreName, key: DbKey): Promise<T | undefined> {
    return (await this.run(store, 'readonly', (s) => s.get(key))) as T | undefined;
  }

  async put(store: StoreName, key: DbKey, value: unknown): Promise<void> {
    await this.run(store, 'readwrite', (s) => s.put(value, key));
  }

  async delete(store: StoreName, key: DbKey | IDBKeyRange): Promise<void> {
    await this.run(store, 'readwrite', (s) => s.delete(key));
  }

  async getAll<T>(store: StoreName, range?: IDBKeyRange): Promise<T[]> {
    return ((await this.run(store, 'readonly', (s) => s.getAll(range))) ?? []) as T[];
  }

  async keys(store: StoreName, range?: IDBKeyRange): Promise<DbKey[]> {
    return ((await this.run(store, 'readonly', (s) => s.getAllKeys(range))) ?? []) as DbKey[];
  }

  /** Every entry of one plan in `versions` (by `[id, *]`) or `blobs` (by `<id>:*`). */
  forPlan<T>(store: 'versions' | 'blobs', planId: string): Promise<T[]> {
    return this.getAll<T>(store, planRange(store, planId));
  }

  planKeys(store: 'versions' | 'blobs', planId: string): Promise<DbKey[]> {
    return this.keys(store, planRange(store, planId));
  }

  deleteForPlan(store: 'versions' | 'blobs', planId: string): Promise<void> {
    return this.delete(store, planRange(store, planId));
  }

  close(): void {
    this.db.close();
  }
}

/**
 * Opens the database, or null when IndexedDB is missing, blocked (private windows in some
 * browsers), errors or does not answer in time. `factory` is for tests.
 */
export async function openProjectDb(
  factory: IDBFactory | null = typeof indexedDB === 'undefined' ? null : indexedDB,
  timeoutMs = IDB_TIMEOUT_MS,
): Promise<ProjectDb | null> {
  if (!factory) return null;
  try {
    const db = await withTimeout(
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const d = req.result;
          for (const name of STORES)
            if (!d.objectStoreNames.contains(name)) d.createObjectStore(name);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
        req.onblocked = () => reject(new Error('IndexedDB open blocked'));
      }),
      timeoutMs,
    );
    return new ProjectDb(db, timeoutMs);
  } catch {
    return null;
  }
}
