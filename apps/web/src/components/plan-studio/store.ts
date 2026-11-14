import { PlanScene, PlanSceneAny } from '@tatva/contracts';
import { upgradePlan } from '@tatva/design';
import { z } from 'zod';
import {
  type DbKey,
  isQuotaError,
  openProjectDb,
  type ProjectDb,
  type StoredBlob,
} from './project-db';

/**
 * Plans saved on this device (spec §2, D-PS-01), because web member sign-in does not exist yet.
 * Every read is parsed with the contract schema, so a damaged entry is skipped, not trusted. Named
 * versions are full copies (at most 20 per plan).
 *
 * DS-006: entries saved before plan-2 are `plan-1`. Reads accept either and upgrade to `plan-2`
 * (losslessly, `upgradePlan`); writes are always `plan-2`.
 *
 * BF-080 (D-BF-0800 to D-BF-0805, REVIEW): the store keeps the same names and meanings but is now
 * asynchronous and kept in IndexedDB (`project-db.ts`), which holds far more than localStorage and
 * can keep the uploaded plan image. On the first open after this change, every localStorage plan,
 * version list and BF-020 conversation and draft key is copied across once, read back to check it,
 * and the flag `tatva.plans.migrated-idb.v1` is set. The localStorage copies are never deleted here
 * (D-BF-0802: one release later). When IndexedDB cannot open (private windows in some browsers,
 * blocked storage, an error), the old localStorage store is used unchanged: decided once per page
 * load. Writes run one after another in a small queue, so a read always sees the last write.
 * The Simple or Advanced mode is never stored here (D-BF-0115; it stays in `prefs.ts`).
 */

/** A stored scene of either version as plan-2, or null when it is neither. */
export function readScene(raw: unknown): PlanScene | null {
  const parsed = PlanSceneAny.safeParse(raw);
  return parsed.success ? upgradePlan(parsed.data) : null;
}

/** The highest plan schema this build reads (`plan-2`). */
const KNOWN_SCHEMA = 2;

/**
 * An imported plan file (DS-006): `plan-1` or `plan-2` comes back as `plan-2`; a file from a newer
 * Tatva (`plan-3` and later) is refused with its own message rather than "not a plan file".
 */
export function readPlanFile(
  raw: unknown,
): { ok: true; scene: PlanScene } | { ok: false; reason: string } {
  const scene = readScene(raw);
  if (scene) return { ok: true, scene };
  const schema = (raw as { schema?: unknown } | null)?.schema;
  const m = typeof schema === 'string' ? /^plan-(\d+)$/.exec(schema) : null;
  if (m && Number(m[1]) > KNOWN_SCHEMA)
    return { ok: false, reason: 'This plan file was made by a newer version of Tatva.' };
  return {
    ok: false,
    reason: 'That is not a Tatva plan file, or it has values outside the allowed range.',
  };
}

export interface StoredPlanMeta {
  id: string;
  name: string;
  updated_at: string;
  rooms: number;
  /** BF-080 (D-BF-0803): whether the browser agreed to keep this site's storage. */
  persisted?: boolean;
}

const StoredPlanMetaSchema = z
  .object({
    id: z.string().min(1).max(40),
    name: z.string().max(200),
    updated_at: z.string().max(40),
    rooms: z.number().int().min(0),
    persisted: z.boolean().optional(),
  })
  .strip();

export interface StoredVersion {
  id: string;
  label: string;
  at: string;
  scene: PlanScene;
}

export const MAX_VERSIONS = 20;

/** The exact copy for storage problems (BF-080 items 13 and 14; copy.md `save.*`). */
export const STORAGE_COPY = {
  quota:
    "This browser's storage is full. Download your project to keep it, then delete an old design.",
  private:
    'This browser is not keeping your design, which happens in private windows. Download your project before you close this tab.',
  moveFailedOne:
    'One design could not be moved to the new storage. It is still here, and you can download it.',
  moveFailedMany:
    '{count} designs could not be moved to the new storage. They are still here, and you can download them.',
} as const;

export type SaveResult =
  | { ok: true; at: string }
  | { ok: false; reason: string; code: 'quota' | 'blocked' | 'invalid' | 'failed' };

const BLOCKED: SaveResult = {
  ok: false,
  reason: 'This browser does not allow saving on the device.',
  code: 'blocked',
};
const INVALID: SaveResult = {
  ok: false,
  reason: 'The plan has a value outside the allowed range, so it was not saved.',
  code: 'invalid',
};
const QUOTA: SaveResult = { ok: false, reason: STORAGE_COPY.quota, code: 'quota' };

// ---------------------------------------------------------------------------------------------
// localStorage: the store before BF-080, kept unchanged as the fallback and the migration source.

const INDEX = 'tatva.plans.index.v1';
const PLAN = (id: string) => `tatva.plans.plan.v1.${id}`;
const VERSIONS = (id: string) => `tatva.plans.versions.v1.${id}`;
const PLAN_PREFIX = 'tatva.plans.plan.v1.';
/** BF-020's keys (`conversation/draft-store.ts`); only the storage under them changes here. */
export const LEGACY_DRAFT_KEY = 'tatva.plans.draft.v1';
export const LEGACY_CONVERSATION_PREFIX = 'tatva.plans.conversation.v1.';
export const MIGRATED_KEY = 'tatva.plans.migrated-idb.v1';
export const PERSIST_ASKED_KEY = 'tatva.plans.persist-asked.v1';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function localAvailable(): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem('tatva.plans.probe', '1');
    s.removeItem('tatva.plans.probe');
    return true;
  } catch {
    return false;
  }
}

function legacyList(): StoredPlanMeta[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(INDEX) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x) => {
      const m = StoredPlanMetaSchema.safeParse(x);
      return m.success ? [m.data] : [];
    });
  } catch {
    return [];
  }
}

function legacyRaw(id: string): string | null {
  try {
    return storage()?.getItem(PLAN(id)) ?? null;
  } catch {
    return null;
  }
}

function legacyLoad(id: string): PlanScene | null {
  try {
    return readScene(JSON.parse(legacyRaw(id) ?? 'null'));
  } catch {
    return null;
  }
}

function legacySave(id: string, scene: PlanScene): SaveResult {
  const s = storage();
  if (!s) return BLOCKED;
  const at = new Date().toISOString();
  try {
    s.setItem(PLAN(id), JSON.stringify(scene));
    const others = legacyList().filter((p) => p.id !== id);
    s.setItem(
      INDEX,
      JSON.stringify([
        { id, name: scene.name, updated_at: at, rooms: scene.rooms.length },
        ...others,
      ]),
    );
    return { ok: true, at };
  } catch (e) {
    return isQuotaError(e)
      ? QUOTA
      : {
          ok: false,
          reason: 'Device storage is full. Delete an old plan or export this one.',
          code: 'failed',
        };
  }
}

function legacyRemove(id: string): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(PLAN(id));
    s.removeItem(VERSIONS(id));
    s.removeItem(`${LEGACY_CONVERSATION_PREFIX}${id}`);
    const left = legacyList().filter((p) => p.id !== id);
    if (left.length !== legacyList().length) s.setItem(INDEX, JSON.stringify(left));
  } catch {
    /* storage blocked: nothing to remove */
  }
}

function parseVersions(raw: unknown): StoredVersion[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((v) => {
    const x = v as Partial<StoredVersion> | null;
    const scene = readScene(x?.scene);
    return scene &&
      x &&
      typeof x.id === 'string' &&
      typeof x.label === 'string' &&
      typeof x.at === 'string'
      ? [{ id: x.id, label: x.label, at: x.at, scene }]
      : [];
  });
}

function legacyVersions(id: string): StoredVersion[] {
  try {
    return parseVersions(JSON.parse(storage()?.getItem(VERSIONS(id)) ?? '[]'));
  } catch {
    return [];
  }
}

function legacyWriteVersions(id: string, list: StoredVersion[]): SaveResult {
  const s = storage();
  if (!s) return BLOCKED;
  try {
    s.setItem(VERSIONS(id), JSON.stringify(list));
    return { ok: true, at: new Date().toISOString() };
  } catch (e) {
    return isQuotaError(e)
      ? QUOTA
      : { ok: false, reason: 'Device storage is full. Delete an old version.', code: 'failed' };
  }
}

// ---------------------------------------------------------------------------------------------
// Which store this page uses, decided once per page load.

type Backend = { kind: 'idb'; db: ProjectDb } | { kind: 'local' };

export interface OpenResult {
  backend: 'idb' | 'local';
  /** IndexedDB exists but would not open, or nothing can be saved: show the private-mode note. */
  privateMode: boolean;
  /** Designs that could not be moved on this open (the one-time note); empty on later opens. */
  moveFailed: { id: string; name: string }[];
}

let backend: Backend = { kind: 'local' };
let opening: Promise<OpenResult> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Runs writes one after another, so every read sees the last write. */
function enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

async function settled(): Promise<void> {
  await queue;
}

export type StorageProblem = 'quota' | 'private';
const problemListeners = new Set<(p: StorageProblem) => void>();

/** Called when a background write finds the storage full. Returns the unsubscribe function. */
export function onStorageProblem(fn: (p: StorageProblem) => void): () => void {
  problemListeners.add(fn);
  return () => problemListeners.delete(fn);
}

function report(p: StorageProblem): void {
  for (const fn of problemListeners) fn(p);
}

/**
 * Opens the store once per page load: IndexedDB when it opens (moving old designs across the
 * first time), the old localStorage store otherwise. `onMoving` is called if the move takes over
 * a second (an engineering target), so the screen can say "Moving your designs to safer storage".
 */
export function openProjectStore(
  opts: { onMoving?: () => void; factory?: IDBFactory } = {},
): Promise<OpenResult> {
  opening ??= (async (): Promise<OpenResult> => {
    const hasIdb = opts.factory !== undefined || typeof indexedDB !== 'undefined';
    const db = await openProjectDb(opts.factory);
    if (!db) {
      backend = { kind: 'local' };
      return { backend: 'local', privateMode: hasIdb || !localAvailable(), moveFailed: [] };
    }
    backend = { kind: 'idb', db };
    let moveFailed: OpenResult['moveFailed'] = [];
    if (!readMigrated()) {
      const timer = opts.onMoving ? setTimeout(opts.onMoving, 1_000) : null;
      try {
        moveFailed = await migrate(db);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    try {
      await hydrate(db);
    } catch {
      // The database stopped answering after it opened: fall back for this page load.
      backend = { kind: 'local' };
      return { backend: 'local', privateMode: true, moveFailed };
    }
    return { backend: 'idb', privateMode: false, moveFailed };
  })();
  return opening;
}

async function ready(): Promise<Backend> {
  await openProjectStore();
  return backend;
}

/** Tests only: forget the decision so the next call opens again. */
export function resetProjectStoreForTests(): void {
  if (backend.kind === 'idb') backend.db.close();
  backend = { kind: 'local' };
  opening = null;
  queue = Promise.resolve();
  memDesign.clear();
  memDraft = undefined;
  problemListeners.clear();
}

/** Synchronous: true when designs can be kept on this device (IndexedDB, or localStorage). */
export function storageAvailable(): boolean {
  return backend.kind === 'idb' || localAvailable();
}

// ---------------------------------------------------------------------------------------------
// One-time move from localStorage (BF-080 item 3).

function readMigrated(): boolean {
  try {
    return (storage()?.getItem(MIGRATED_KEY) ?? null) !== null;
  } catch {
    return false;
  }
}

function localKeys(prefix: string): string[] {
  const s = storage();
  if (!s) return [];
  const out: string[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(prefix)) out.push(k);
    }
  } catch {
    /* storage blocked */
  }
  return out;
}

function parseJson(raw: string | null | undefined): unknown {
  if (raw === null || raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function migrate(db: ProjectDb): Promise<{ id: string; name: string }[]> {
  const s = storage();
  if (!s) return [];
  const failed: { id: string; name: string }[] = [];
  const index = legacyList();
  const ids = new Set([
    ...index.map((m) => m.id),
    ...localKeys(PLAN_PREFIX).map((k) => k.slice(PLAN_PREFIX.length)),
  ]);
  for (const id of ids) {
    const meta = index.find((m) => m.id === id);
    const scene = legacyLoad(id);
    const name = meta?.name ?? scene?.name ?? 'Untitled plan';
    if (!scene) {
      failed.push({ id, name });
      continue;
    }
    try {
      const m: StoredPlanMeta = {
        id,
        name: meta?.name ?? scene.name,
        updated_at: meta?.updated_at ?? new Date().toISOString(),
        rooms: meta?.rooms ?? scene.rooms.length,
      };
      const versions = legacyVersions(id).slice(0, MAX_VERSIONS);
      await db.put('plans', id, scene);
      for (const v of versions) await db.put('versions', [id, v.id], v);
      await db.put('projects', id, m);
      const backScene = await db.get('plans', id);
      const backVersions = await db.forPlan('versions', id);
      const backMeta = await db.get('projects', id);
      if (!same(backScene, scene) || backVersions.length !== versions.length || !same(backMeta, m))
        throw new Error('read back differs');
    } catch {
      failed.push({ id, name });
      // Leave nothing half-moved: localStorage stays the copy this plan is read from.
      await Promise.allSettled([
        db.delete('projects', id),
        db.delete('plans', id),
        db.deleteForPlan('versions', id),
      ]);
    }
  }
  // BF-020 conversation turns (with BF-070 locks) for each plan, as stored.
  for (const key of localKeys(LEGACY_CONVERSATION_PREFIX)) {
    const id = key.slice(LEGACY_CONVERSATION_PREFIX.length);
    const value = parseJson(s.getItem(key));
    if (value === undefined) continue;
    try {
      await db.put('design', id, value);
      if (!same(await db.get('design', id), value)) throw new Error('read back differs');
    } catch {
      await db.delete('design', id).catch(() => undefined);
      if (!failed.some((f) => f.id === id))
        failed.push({ id, name: index.find((m) => m.id === id)?.name ?? 'Untitled plan' });
    }
  }
  // BF-020's draft (before a plan exists).
  const draft = parseJson(s.getItem(LEGACY_DRAFT_KEY));
  if (draft !== undefined) {
    try {
      await db.put('drafts', 'current', draft);
      if (!same(await db.get('drafts', 'current'), draft)) throw new Error('read back differs');
    } catch {
      await db.delete('drafts', 'current').catch(() => undefined);
    }
  }
  try {
    s.setItem(
      MIGRATED_KEY,
      JSON.stringify({ at: new Date().toISOString(), failed: failed.map((f) => f.id) }),
    );
  } catch {
    /* the move runs again next time; copies are verified, so running twice is harmless */
  }
  return failed;
}

// ---------------------------------------------------------------------------------------------
// The synchronous view `conversation/draft-store.ts` reads and writes through (BF-080 item 3a).
// Its keys and functions stay the same; under IndexedDB the draft and each plan's conversation are
// held in memory (loaded once when the store opens) and written through to the database.

const memDesign = new Map<string, unknown>();
let memDraft: unknown = undefined;

async function hydrate(db: ProjectDb): Promise<void> {
  const keys = await db.keys('design');
  const values = await db.getAll<unknown>('design');
  memDesign.clear();
  keys.forEach((k, i) => {
    if (typeof k === 'string') memDesign.set(k, values[i]);
  });
  memDraft = await db.get('drafts', 'current');
}

type Mapped = { store: 'drafts'; key: 'current' } | { store: 'design'; key: string };

function mapKey(key: string): Mapped | null {
  if (key === LEGACY_DRAFT_KEY) return { store: 'drafts', key: 'current' };
  if (key.startsWith(LEGACY_CONVERSATION_PREFIX))
    return { store: 'design', key: key.slice(LEGACY_CONVERSATION_PREFIX.length) };
  return null;
}

const clone = (v: unknown): unknown => JSON.parse(JSON.stringify(v)) as unknown;

/** The stored value under a draft-store key, or null. */
export function deviceRead(key: string): unknown {
  const m = backend.kind === 'idb' ? mapKey(key) : null;
  if (m) {
    const v = m.store === 'drafts' ? memDraft : memDesign.get(m.key);
    return v === undefined ? null : clone(v);
  }
  return parseJson(storage()?.getItem(key)) ?? null;
}

/** Writes a draft-store value; false when storage is blocked or full. */
export function deviceWrite(key: string, value: unknown): boolean {
  const m = backend.kind === 'idb' ? mapKey(key) : null;
  if (m && backend.kind === 'idb') {
    const db = backend.db;
    const v = clone(value);
    if (m.store === 'drafts') memDraft = v;
    else memDesign.set(m.key, v);
    void enqueue(() => db.put(m.store, m.key, v)).catch((e: unknown) => {
      if (isQuotaError(e)) report('quota');
    });
    return true;
  }
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    if (isQuotaError(e)) report('quota');
    return false;
  }
}

export function deviceRemove(key: string): void {
  const m = backend.kind === 'idb' ? mapKey(key) : null;
  if (m && backend.kind === 'idb') {
    const db = backend.db;
    if (m.store === 'drafts') memDraft = undefined;
    else memDesign.delete(m.key);
    void enqueue(() => db.delete(m.store, m.key)).catch(() => undefined);
    return;
  }
  try {
    storage()?.removeItem(key);
  } catch {
    /* storage blocked: nothing to remove */
  }
}

// ---------------------------------------------------------------------------------------------
// The plan store (names and meanings as before; now asynchronous).

export async function listPlans(): Promise<StoredPlanMeta[]> {
  const b = await ready();
  await settled();
  const legacy = legacyList();
  let list = legacy;
  if (b.kind === 'idb') {
    try {
      const rows = await b.db.getAll<unknown>('projects');
      const metas = rows.flatMap((r) => {
        const m = StoredPlanMetaSchema.safeParse(r);
        return m.success ? [m.data] : [];
      });
      // A plan that could not be moved (or was saved while IndexedDB was unavailable) is still
      // listed from localStorage, so nothing disappears.
      list = [...metas, ...legacy.filter((l) => !metas.some((m) => m.id === l.id))];
    } catch {
      list = legacy;
    }
  }
  return [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function loadPlan(id: string): Promise<PlanScene | null> {
  const b = await ready();
  await settled();
  if (b.kind === 'idb') {
    try {
      const raw = await b.db.get('plans', id);
      if (raw !== undefined) return readScene(raw);
    } catch {
      /* fall through to the localStorage copy */
    }
  }
  return legacyLoad(id);
}

/** DS-015 (section 12): the stored text of a plan that no longer parses, so the person can
 * download it instead of facing a blank editor. Null when nothing is stored. */
export async function loadRawPlan(id: string): Promise<string | null> {
  const b = await ready();
  await settled();
  if (b.kind === 'idb') {
    try {
      const raw = await b.db.get('plans', id);
      if (raw !== undefined) return JSON.stringify(raw);
    } catch {
      /* fall through */
    }
  }
  return legacyRaw(id);
}

function levelsWithUnderlay(scene: PlanScene): Set<string> {
  return new Set(scene.levels.filter((l) => l.underlay).map((l) => l.id));
}

async function askPersistOnce(db: ProjectDb, id: string): Promise<void> {
  const s = storage();
  try {
    if (!s || s.getItem(PERSIST_ASKED_KEY)) return;
    s.setItem(PERSIST_ASKED_KEY, new Date().toISOString());
  } catch {
    return;
  }
  if (typeof navigator === 'undefined' || typeof navigator.storage?.persist !== 'function') return;
  try {
    const granted = await navigator.storage.persist();
    await enqueue(async () => {
      const meta = StoredPlanMetaSchema.safeParse(await db.get('projects', id));
      if (meta.success) await db.put('projects', id, { ...meta.data, persisted: granted });
    });
  } catch {
    /* never blocks saving (D-BF-0803) */
  }
}

export async function savePlan(id: string, scene: PlanScene): Promise<SaveResult> {
  const b = await ready();
  const parsed = PlanScene.safeParse(scene);
  if (!parsed.success) return INVALID;
  if (b.kind === 'local') return enqueue(() => legacySave(id, parsed.data));
  const db = b.db;
  const result = await enqueue(async (): Promise<SaveResult> => {
    const at = new Date().toISOString();
    try {
      const old = StoredPlanMetaSchema.safeParse(await db.get('projects', id));
      await db.put('plans', id, parsed.data);
      await db.put('projects', id, {
        id,
        name: parsed.data.name,
        updated_at: at,
        rooms: parsed.data.rooms.length,
        ...(old.success && old.data.persisted !== undefined
          ? { persisted: old.data.persisted }
          : {}),
      } satisfies StoredPlanMeta);
      // An image whose level no longer has an underlay was removed: drop its file (item 5).
      const keep = levelsWithUnderlay(parsed.data);
      for (const key of await db.planKeys('blobs', id))
        if (typeof key === 'string' && !keep.has(key.slice(id.length + 1)))
          await db.delete('blobs', key);
      return { ok: true, at };
    } catch (e) {
      if (isQuotaError(e)) {
        report('quota');
        return QUOTA;
      }
      return {
        ok: false,
        reason: 'The design could not be saved in this browser.',
        code: 'failed',
      };
    }
  });
  if (result.ok) void askPersistOnce(db, id);
  return result;
}

export async function deletePlan(id: string): Promise<void> {
  const b = await ready();
  await enqueue(async () => {
    if (b.kind === 'idb') {
      memDesign.delete(id);
      await Promise.allSettled([
        b.db.delete('projects', id),
        b.db.delete('plans', id),
        b.db.delete('design', id),
        b.db.deleteForPlan('versions', id),
        b.db.deleteForPlan('blobs', id),
      ]);
    }
    // The person asked for the design to go, so its old localStorage copy goes too.
    legacyRemove(id);
  });
}

async function idbHasPlan(db: ProjectDb, id: string): Promise<boolean> {
  try {
    return (await db.get('plans', id)) !== undefined;
  } catch {
    return false;
  }
}

export async function listVersions(id: string): Promise<StoredVersion[]> {
  const b = await ready();
  await settled();
  if (b.kind === 'idb' && (await idbHasPlan(b.db, id))) {
    try {
      return parseVersions(await b.db.forPlan('versions', id)).sort((x, y) =>
        y.at === x.at ? y.id.localeCompare(x.id) : y.at.localeCompare(x.at),
      );
    } catch {
      return [];
    }
  }
  return legacyVersions(id);
}

let versionSeq = 0;
function versionId(): string {
  versionSeq = (versionSeq + 1) % 1_000;
  return `v${Date.now()}${String(versionSeq).padStart(3, '0')}`;
}

export async function addVersion(id: string, label: string, scene: PlanScene): Promise<SaveResult> {
  const b = await ready();
  const at = new Date().toISOString();
  const v: StoredVersion = {
    id: versionId(),
    label: label.trim().slice(0, 60) || 'Version',
    at,
    scene,
  };
  // A plan still read from localStorage (not moved, or saved while IndexedDB was away) keeps its
  // versions there too.
  if (b.kind === 'local' || (!(await idbHasPlan(b.db, id)) && legacyRaw(id) !== null))
    return enqueue(() =>
      legacyWriteVersions(id, [v, ...legacyVersions(id)].slice(0, MAX_VERSIONS)),
    );
  const db = b.db;
  return enqueue(async (): Promise<SaveResult> => {
    try {
      await db.put('versions', [id, v.id], v);
      const all = parseVersions(await db.forPlan('versions', id)).sort((x, y) =>
        y.at === x.at ? y.id.localeCompare(x.id) : y.at.localeCompare(x.at),
      );
      for (const old of all.slice(MAX_VERSIONS)) await db.delete('versions', [id, old.id]);
      return { ok: true, at };
    } catch (e) {
      if (isQuotaError(e)) {
        report('quota');
        return QUOTA;
      }
      return {
        ok: false,
        reason: 'The version could not be saved in this browser.',
        code: 'failed',
      };
    }
  });
}

export async function deleteVersion(id: string, versionId: string): Promise<void> {
  const b = await ready();
  await enqueue(async () => {
    if (b.kind === 'idb') await b.db.delete('versions', [id, versionId]).catch(() => undefined);
    const legacy = legacyVersions(id);
    if (legacy.some((v) => v.id === versionId))
      legacyWriteVersions(
        id,
        legacy.filter((v) => v.id !== versionId),
      );
  });
}

/** BF-080: puts imported versions on a new plan (newest first, at most 20). */
export async function putVersions(id: string, versions: StoredVersion[]): Promise<SaveResult> {
  const b = await ready();
  const list = versions.slice(0, MAX_VERSIONS);
  if (b.kind === 'local') return enqueue(() => legacyWriteVersions(id, list));
  const db = b.db;
  return enqueue(async (): Promise<SaveResult> => {
    try {
      for (const v of list) await db.put('versions', [id, v.id], v);
      return { ok: true, at: new Date().toISOString() };
    } catch (e) {
      return isQuotaError(e) ? QUOTA : { ok: false, reason: 'Versions not saved.', code: 'failed' };
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Uploaded plan images (BF-080 item 5), one per level, only under IndexedDB.

export interface UnderlayImage {
  level_id: string;
  type: string;
  name: string;
  bytes: ArrayBuffer;
}

const blobKey = (planId: string, levelId: string) => `${planId}:${levelId}`;

async function toBuffer(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === 'function') return b.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsArrayBuffer(b);
  });
}

/** Keeps the uploaded image of a level. Under localStorage it is not kept (too small). */
export async function saveUnderlayImage(
  planId: string,
  levelId: string,
  file: Blob,
  name: string,
): Promise<SaveResult> {
  const b = await ready();
  if (b.kind !== 'idb') return BLOCKED;
  const db = b.db;
  const bytes = await toBuffer(file);
  const value: StoredBlob = { type: file.type, name: name.slice(0, 200) || 'plan', bytes };
  return enqueue(async (): Promise<SaveResult> => {
    try {
      await db.put('blobs', blobKey(planId, levelId), value);
      return { ok: true, at: new Date().toISOString() };
    } catch (e) {
      if (isQuotaError(e)) {
        report('quota');
        return QUOTA;
      }
      return { ok: false, reason: 'The plan image could not be kept.', code: 'failed' };
    }
  });
}

/** Every kept image of a plan; one that fails to load is skipped. */
export async function listUnderlayImages(planId: string): Promise<UnderlayImage[]> {
  const b = await ready();
  if (b.kind !== 'idb') return [];
  await settled();
  try {
    const keys: DbKey[] = await b.db.planKeys('blobs', planId);
    const rows = await b.db.forPlan<StoredBlob>('blobs', planId);
    return rows.flatMap((r, i) => {
      const k = keys[i];
      if (typeof k !== 'string' || !r || !(r.bytes instanceof ArrayBuffer)) return [];
      return [{ level_id: k.slice(planId.length + 1), type: r.type, name: r.name, bytes: r.bytes }];
    });
  } catch {
    return [];
  }
}

/**
 * An object URL for the plan's uploaded image (the first level that has an underlay and a kept
 * file), or null. The caller revokes it when the editor closes.
 */
export async function underlayUrlFor(planId: string, scene: PlanScene): Promise<string | null> {
  const levels = levelsWithUnderlay(scene);
  if (!levels.size) return null;
  const images = await listUnderlayImages(planId);
  const img = images.find((i) => levels.has(i.level_id));
  if (!img) return null;
  try {
    return URL.createObjectURL(new Blob([img.bytes], { type: img.type }));
  } catch {
    return null;
  }
}

export function newPlanId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
