import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { openProjectStore, resetProjectStoreForTests } from './store';

/**
 * BF-080 tests only: a localStorage stand-in with `length` and `key` (the migration walks the keys),
 * and a fresh fake IndexedDB per test (`fake-indexeddb`, a dev dependency, D-BF-0801).
 */
export class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
  keys() {
    return [...this.m.keys()];
  }
}

/** Node tests: a bare `window` with only localStorage. */
export function useMemoryWindow(): MemoryStorage {
  const ls = new MemoryStorage();
  (globalThis as unknown as { window: { localStorage: MemoryStorage } }).window = {
    localStorage: ls,
  };
  return ls;
}

/** Opens the store on a new, empty fake IndexedDB. */
export async function openFreshStore(factory: IDBFactory = new IDBFactory()) {
  resetProjectStoreForTests();
  return { factory, result: await openProjectStore({ factory }) };
}
