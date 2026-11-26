import type * as Y from 'yjs';
import type { SceneElement, SceneOp } from './index';

/**
 * G-16 (09_CANVAS section 9, D-G-06): the canvas as a Yjs document. The root `Y.Map` named `elements`
 * holds one `Y.Map` per element id, with one entry per field, so two people editing different fields
 * of one element both win and two people editing the same field resolve last-writer-wins, with no
 * dialog. `props` is one value (a whole object), as in the G-13 field merge.
 *
 * Postgres stays the store: the realtime service turns the document back into G-13 op batches with
 * `diffScenes` (what changed since the last save) and sends them through the API's write path.
 *
 * Yjs is imported for types only: nested maps are made with the class of the document's own root map,
 * so the CommonJS build of this package never mixes with the ESM copy of Yjs the caller loaded (Yjs
 * refuses content from a second copy).
 */
export const Y_ELEMENTS = 'elements';
const FIELDS = [
  'type',
  'parent_id',
  'z',
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'props',
  'locked',
  'hidden',
  'file_id',
] as const;
const UPDATABLE = [
  'parent_id',
  'z',
  'x',
  'y',
  'w',
  'h',
  'rotation',
  'props',
  'locked',
  'hidden',
] as const;

/** An element as the realtime layer carries it (the G-13 row without its per-row version). */
export type LiveElement = Omit<SceneElement, 'version'> & { file_id?: string | null };

export const elementsOf = (doc: Y.Doc): Y.Map<Y.Map<unknown>> => doc.getMap(Y_ELEMENTS);

type MapClass = new () => Y.Map<unknown>;
const mapClassOf = (doc: Y.Doc) => elementsOf(doc).constructor as unknown as MapClass;

function toYMap(e: LiveElement, MapCtor: MapClass): Y.Map<unknown> {
  const m = new MapCtor();
  for (const f of FIELDS)
    m.set(f, f === 'file_id' ? (e.file_id ?? null) : f === 'hidden' ? e.hidden === true : e[f]);
  return m;
}

/** Fills an empty document with the elements (one transaction, tagged with `origin`). */
export function sceneToYDoc(
  doc: Y.Doc,
  elements: readonly LiveElement[],
  origin: unknown = 'load',
): void {
  const map = elementsOf(doc);
  const Ctor = mapClassOf(doc);
  doc.transact(() => {
    for (const e of elements) map.set(e.id, toYMap(e, Ctor));
  }, origin);
}

/** The document's elements, as plain objects (`version` 1: the realtime layer does not track rows). */
export function yDocToElements(doc: Y.Doc): (SceneElement & { file_id: string | null })[] {
  const out: (SceneElement & { file_id: string | null })[] = [];
  elementsOf(doc).forEach((m, id) => {
    const g = (k: string) => m.get(k);
    out.push({
      id,
      type: g('type') as SceneElement['type'],
      parent_id: (g('parent_id') as string | null) ?? null,
      z: Number(g('z') ?? 0),
      x: Number(g('x') ?? 0),
      y: Number(g('y') ?? 0),
      w: Number(g('w') ?? 0),
      h: Number(g('h') ?? 0),
      rotation: Number(g('rotation') ?? 0),
      props: (g('props') as Record<string, unknown>) ?? {},
      locked: g('locked') === true,
      hidden: g('hidden') === true,
      version: 1,
      file_id: (g('file_id') as string | null) ?? null,
    });
  });
  return out;
}

/** Applies local G-13 ops to the document (the web editor's changes while live). Deletes take descendants. */
export function applyOpsToYDoc(doc: Y.Doc, ops: readonly SceneOp[], origin: unknown): void {
  const map = elementsOf(doc);
  const Ctor = mapClassOf(doc);
  doc.transact(() => {
    for (const o of ops) {
      if (o.op === 'create') map.set(o.element.id, toYMap(o.element as LiveElement, Ctor));
      else if (o.op === 'reorder') map.get(o.id)?.set('z', o.z);
      else if (o.op === 'update') {
        const m = map.get(o.id);
        if (!m) continue;
        for (const [k, v] of Object.entries(o.fields)) {
          m.set(k, v);
          if (k === 'props')
            m.set(
              'file_id',
              typeof (v as Record<string, unknown>).file_id === 'string'
                ? (v as Record<string, unknown>).file_id
                : (m.get('file_id') ?? null),
            );
        }
      } else {
        const gone = new Set([o.id]);
        let grew = true;
        while (grew) {
          grew = false;
          map.forEach((m, id) => {
            if (!gone.has(id) && gone.has(m.get('parent_id') as string)) {
              gone.add(id);
              grew = true;
            }
          });
        }
        for (const id of gone) map.delete(id);
      }
    }
  }, origin);
}

const same = (a: unknown, b: unknown) =>
  typeof a === 'object' || typeof b === 'object'
    ? JSON.stringify(a) === JSON.stringify(b)
    : a === b;

/**
 * The G-13 ops that turn `before` into `after`: creates (parents before children), field updates
 * (only what changed), and deletes of top-most removed elements (the server removes descendants).
 */
export function diffScenes(
  before: ReadonlyMap<string, LiveElement>,
  after: ReadonlyMap<string, LiveElement>,
): SceneOp[] {
  const ops: SceneOp[] = [];
  const created = [...after.values()].filter((e) => !before.has(e.id));
  const depth = (e: LiveElement): number => {
    let d = 0;
    let p = e.parent_id;
    while (p && d < 50 && after.has(p)) {
      d += 1;
      p = after.get(p)!.parent_id;
    }
    return d;
  };
  for (const e of created.sort((a, b) => depth(a) - depth(b))) {
    const { file_id: _f, hidden, ...el } = e;
    void _f;
    // A shown element is created without the field, so an API that predates it still accepts it.
    ops.push({ op: 'create', element: hidden === true ? { ...el, hidden: true } : el });
  }
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) continue;
    const fields: Record<string, unknown> = {};
    for (const f of UPDATABLE)
      if (f === 'hidden') {
        if ((a.hidden === true) !== (b.hidden === true)) fields.hidden = a.hidden === true;
      } else if (!same(a[f], b[f])) fields[f] = a[f];
    if (Object.keys(fields).length) ops.push({ op: 'update', id, fields });
  }
  for (const [id, b] of before) {
    if (after.has(id)) continue;
    if (b.parent_id && before.has(b.parent_id) && !after.has(b.parent_id)) continue;
    ops.push({ op: 'delete', id });
  }
  return ops;
}

/** A map by id, for `diffScenes`. */
export const byId = <T extends { id: string }>(els: readonly T[]): Map<string, T> =>
  new Map(els.map((e) => [e.id, e]));
