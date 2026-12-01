/**
 * G-13 (D-G-05 Option A, 09_CANVAS): the Creative Canvas scene model. Framework-free and pure, shared
 * by the web renderer (Konva), the API (op validation and merge) and the phone (G-17). An element is a
 * row (`canvas_elements`): type, parent (group or frame), fractional `z`, box, rotation, props, lock and
 * a per-element version. Ops create, update fields, delete and reorder; the server applies a batch in
 * one transaction and merges field by field.
 */
export const ELEMENT_TYPES = [
  'image',
  'text',
  'shape',
  'line',
  'frame',
  'group',
  'sticky',
  'swatch',
  'product',
  'plan_snapshot',
  'video',
] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export interface SceneElement {
  id: string;
  type: ElementType;
  parent_id: string | null;
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  props: Record<string, unknown>;
  locked: boolean;
  /** Not drawn, not hit and left out of exports and the shared viewer (with what is inside it). */
  hidden?: boolean;
  version: number;
}

export type Scene = ReadonlyMap<string, SceneElement>;

/** The fields an update op may change (never id, type or version). */
export const UPDATABLE = [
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
export type UpdatableField = (typeof UPDATABLE)[number];

export type SceneOp =
  | { op: 'create'; element: Omit<SceneElement, 'version'> }
  | { op: 'update'; id: string; fields: Partial<Pick<SceneElement, UpdatableField>> }
  | { op: 'delete'; id: string }
  | { op: 'reorder'; id: string; z: number };

export class SceneOpError extends Error {
  constructor(
    readonly code: 'exists' | 'missing' | 'cycle' | 'bad_parent',
    readonly id: string,
  ) {
    super(`${code}:${id}`);
  }
}

export const sceneFrom = (elements: readonly SceneElement[]): Map<string, SceneElement> =>
  new Map(elements.map((e) => [e.id, e]));

/** Whether `parent` sits under `id` (a parent may never be its own descendant). */
function descends(scene: Scene, parent: string | null, id: string): boolean {
  for (let p = parent; p; p = scene.get(p)?.parent_id ?? null) if (p === id) return true;
  return false;
}

/** Applies ops in order; deleting an element deletes its children (as the CASCADE does). */
export function applyOps(scene: Scene, ops: readonly SceneOp[]): Map<string, SceneElement> {
  const next = new Map(scene);
  for (const o of ops) {
    if (o.op === 'create') {
      if (next.has(o.element.id)) throw new SceneOpError('exists', o.element.id);
      if (o.element.parent_id && !isContainer(next.get(o.element.parent_id)))
        throw new SceneOpError('bad_parent', o.element.id);
      next.set(o.element.id, { ...o.element, version: 1 });
    } else if (o.op === 'delete') {
      if (!next.has(o.id)) throw new SceneOpError('missing', o.id);
      for (const id of [o.id, ...descendantsOf(next, o.id)]) next.delete(id);
    } else {
      const el = next.get(o.id);
      if (!el) throw new SceneOpError('missing', o.id);
      const fields = o.op === 'reorder' ? { z: o.z } : o.fields;
      if ('parent_id' in fields && fields.parent_id !== undefined) {
        if (
          fields.parent_id &&
          (descends(next, fields.parent_id, o.id) || !isContainer(next.get(fields.parent_id)))
        )
          throw new SceneOpError(
            fields.parent_id === o.id || descends(next, fields.parent_id, o.id)
              ? 'cycle'
              : 'bad_parent',
            o.id,
          );
      }
      next.set(o.id, { ...el, ...fields, version: el.version + 1 });
    }
  }
  return next;
}

const isContainer = (e: SceneElement | undefined) =>
  !!e && (e.type === 'group' || e.type === 'frame');

export function descendantsOf(scene: Scene, id: string): string[] {
  const out: string[] = [];
  const walk = (pid: string) => {
    for (const e of scene.values())
      if (e.parent_id === pid) {
        out.push(e.id);
        walk(e.id);
      }
  };
  walk(id);
  return out;
}

/** Children of a parent (null for the top level) in z order, lowest first. */
export function childrenOf(scene: Scene, parent: string | null): SceneElement[] {
  return [...scene.values()]
    .filter((e) => e.parent_id === parent)
    .sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
}

// ---- fractional z ------------------------------------------------------------------------------

/** The smallest gap before siblings are renumbered (`renumber`). */
export const Z_EPSILON = 1e-9;

/** A z between two neighbours (either may be missing: the ends step by 1). */
export function zBetween(below: number | null, above: number | null): number {
  if (below === null && above === null) return 0;
  if (below === null) return above! - 1;
  if (above === null) return below + 1;
  return (below + above) / 2;
}

/** Whether inserting between these two needs a renumber first. */
export const zTooClose = (below: number, above: number) => above - below < Z_EPSILON * 2;

/** Renumbers siblings 0, 1, 2 ... keeping their order; returns the reorder ops. */
export function renumber(scene: Scene, parent: string | null): SceneOp[] {
  return childrenOf(scene, parent).map((e, i) => ({ op: 'reorder' as const, id: e.id, z: i }));
}

/** z for moving `id` one step forward or back, or to the front or back, among its siblings. */
export function zFor(
  scene: Scene,
  id: string,
  move: 'forward' | 'backward' | 'front' | 'back',
): number | null {
  const el = scene.get(id);
  if (!el) return null;
  const sib = childrenOf(scene, el.parent_id);
  const i = sib.findIndex((e) => e.id === id);
  const others = sib.filter((e) => e.id !== id);
  if (move === 'front')
    return i === sib.length - 1 ? null : zBetween(others.at(-1)?.z ?? null, null);
  if (move === 'back') return i === 0 ? null : zBetween(null, others[0]?.z ?? null);
  if (move === 'forward') {
    if (i === sib.length - 1) return null;
    return zBetween(sib[i + 1]!.z, sib[i + 2]?.z ?? null);
  }
  if (i === 0) return null;
  return zBetween(sib[i - 2]?.z ?? null, sib[i - 1]!.z);
}

// ---- geometry ----------------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Element boxes are relative to their parent; this is the absolute box (rotation ignored for bounds of groups). */
export function absoluteRect(scene: Scene, id: string): Rect | null {
  const el = scene.get(id);
  if (!el) return null;
  let x = el.x;
  let y = el.y;
  for (
    let p = el.parent_id ? scene.get(el.parent_id) : undefined;
    p;
    p = p.parent_id ? scene.get(p.parent_id) : undefined
  ) {
    x += p.x;
    y += p.y;
  }
  return { x, y, w: el.w, h: el.h };
}

export function unionRect(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w));
  const y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The topmost element under a point (absolute units), skipping locked children of groups so a group
 * moves as one; frames are hit by their title bar or empty area only after their children.
 */
export function hitTest(scene: Scene, px: number, py: number): string | null {
  const ordered = drawOrder(scene).reverse();
  for (const e of ordered) {
    if (e.type === 'group') continue;
    const r = absoluteRect(scene, e.id)!;
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h)
      return selectable(scene, e.id);
  }
  return null;
}

/** What a click selects: the outermost group around an element (groups select as one). */
export function selectable(scene: Scene, id: string): string {
  let top = id;
  for (let p = scene.get(id)?.parent_id ?? null; p; p = scene.get(p)?.parent_id ?? null)
    if (scene.get(p)?.type === 'group') top = p;
  return top;
}

/** Every element in paint order: parents before their children, siblings by z. */
export function drawOrder(scene: Scene): SceneElement[] {
  const out: SceneElement[] = [];
  const walk = (parent: string | null) => {
    for (const e of childrenOf(scene, parent)) {
      out.push(e);
      walk(e.id);
    }
  };
  walk(null);
  return out;
}

/** Elements whose box meets the viewport (absolute units): only these request display images. */
export function visibleIds(scene: Scene, viewport: Rect): Set<string> {
  const out = new Set<string>();
  for (const e of scene.values()) {
    const r = absoluteRect(scene, e.id)!;
    if (intersects(r, viewport)) out.add(e.id);
  }
  return out;
}

// ---- snapping, align and distribute -------------------------------------------------------------

export const SNAP_DISTANCE = 6;

export interface SnapResult {
  dx: number;
  dy: number;
  guides: { axis: 'x' | 'y'; at: number }[];
}

/** Snaps a moving box to other boxes' edges and centres, and to the grid (when on), within `SNAP_DISTANCE / zoom`. */
export function snap(
  moving: Rect,
  others: readonly Rect[],
  o: { zoom?: number; grid?: number | null } = {},
): SnapResult {
  const tol = SNAP_DISTANCE / (o.zoom ?? 1);
  const xs = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const ys = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];
  let best = { dx: Infinity, dy: Infinity, gx: NaN, gy: NaN };
  for (const r of others) {
    for (const t of [r.x, r.x + r.w / 2, r.x + r.w])
      for (const s of xs)
        if (Math.abs(t - s) < Math.abs(best.dx) && Math.abs(t - s) <= tol)
          best = { ...best, dx: t - s, gx: t };
    for (const t of [r.y, r.y + r.h / 2, r.y + r.h])
      for (const s of ys)
        if (Math.abs(t - s) < Math.abs(best.dy) && Math.abs(t - s) <= tol)
          best = { ...best, dy: t - s, gy: t };
  }
  if (o.grid) {
    const gx = Math.round(moving.x / o.grid) * o.grid - moving.x;
    const gy = Math.round(moving.y / o.grid) * o.grid - moving.y;
    if (!Number.isFinite(best.dx) && Math.abs(gx) <= tol) best.dx = gx;
    if (!Number.isFinite(best.dy) && Math.abs(gy) <= tol) best.dy = gy;
  }
  const guides: SnapResult['guides'] = [];
  if (!Number.isNaN(best.gx)) guides.push({ axis: 'x', at: best.gx });
  if (!Number.isNaN(best.gy)) guides.push({ axis: 'y', at: best.gy });
  return {
    dx: Number.isFinite(best.dx) ? best.dx : 0,
    dy: Number.isFinite(best.dy) ? best.dy : 0,
    guides,
  };
}

export type Align = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

/** New x or y for each box so they line up on the selection's bounds. */
export function align(
  rects: readonly (Rect & { id: string })[],
  how: Align,
): { id: string; x: number; y: number }[] {
  const b = unionRect(rects);
  if (!b) return [];
  return rects.map((r) => ({
    id: r.id,
    x:
      how === 'left'
        ? b.x
        : how === 'centre'
          ? b.x + (b.w - r.w) / 2
          : how === 'right'
            ? b.x + b.w - r.w
            : r.x,
    y:
      how === 'top'
        ? b.y
        : how === 'middle'
          ? b.y + (b.h - r.h) / 2
          : how === 'bottom'
            ? b.y + b.h - r.h
            : r.y,
  }));
}

/** Equal gaps between three or more boxes along an axis (the first and last stay). */
export function distribute(
  rects: readonly (Rect & { id: string })[],
  axis: 'x' | 'y',
): { id: string; x: number; y: number }[] {
  if (rects.length < 3) return rects.map((r) => ({ id: r.id, x: r.x, y: r.y }));
  const sorted = [...rects].sort((a, b) => (axis === 'x' ? a.x - b.x : a.y - b.y));
  const size = (r: Rect) => (axis === 'x' ? r.w : r.h);
  const start = axis === 'x' ? sorted[0]!.x : sorted[0]!.y;
  const last = sorted.at(-1)!;
  const end = (axis === 'x' ? last.x : last.y) + size(last);
  const gap = (end - start - sorted.reduce((s, r) => s + size(r), 0)) / (sorted.length - 1);
  let at = start;
  return sorted.map((r) => {
    const out = { id: r.id, x: axis === 'x' ? at : r.x, y: axis === 'y' ? at : r.y };
    at += size(r) + gap;
    return out;
  });
}

// ---- undo, clipboard ----------------------------------------------------------------------------

/** Undo history per user: each step stores the ops that undo it and the ops that redo it. */
export const UNDO_CAP = 200;

export interface HistoryStep {
  undo: SceneOp[];
  redo: SceneOp[];
}

export interface History {
  past: HistoryStep[];
  future: HistoryStep[];
}

export const emptyHistory = (): History => ({ past: [], future: [] });

/** The ops that undo `ops` on `before` (computed before applying them). */
export function inverseOps(before: Scene, ops: readonly SceneOp[]): SceneOp[] {
  const inv: SceneOp[] = [];
  let scene: Scene = before;
  for (const o of ops) {
    if (o.op === 'create') inv.unshift({ op: 'delete', id: o.element.id });
    else if (o.op === 'delete') {
      const removed = [o.id, ...descendantsOf(scene, o.id)]
        .map((id) => scene.get(id)!)
        .filter(Boolean);
      for (const e of removed.reverse()) inv.unshift({ op: 'create', element: strip(e) });
    } else {
      const el = scene.get(o.id)!;
      const fields = o.op === 'reorder' ? { z: o.z } : o.fields;
      const prev: Record<string, unknown> = {};
      // `hidden` is optional on the element: undo writes false, never undefined (JSON would drop it).
      for (const k of Object.keys(fields))
        prev[k] = k === 'hidden' ? el.hidden === true : el[k as UpdatableField];
      inv.unshift({ op: 'update', id: o.id, fields: prev });
    }
    scene = applyOps(scene, [o]);
  }
  return inv;
}

const strip = (e: SceneElement): Omit<SceneElement, 'version'> => {
  const { version: _v, ...rest } = e;
  return rest;
};

export function record(h: History, step: HistoryStep): History {
  return { past: [...h.past, step].slice(-UNDO_CAP), future: [] };
}

/**
 * Scenario 2 W2.01 (AC-02): the ops of an undo or redo step that still apply to `scene`, in order.
 * An op whose target a collaborator deleted (or that would now clash) is skipped, never thrown, so
 * the step and the next one still work.
 */
export function playable(scene: Scene, ops: readonly SceneOp[]): SceneOp[] {
  const out: SceneOp[] = [];
  let working: Scene = scene;
  for (const o of ops) {
    try {
      working = applyOps(working, [o]);
      out.push(o);
    } catch (e) {
      if (!(e instanceof SceneOpError)) throw e;
    }
  }
  return out;
}

export function undo(h: History): { history: History; ops: SceneOp[] } | null {
  const step = h.past.at(-1);
  if (!step) return null;
  return { history: { past: h.past.slice(0, -1), future: [step, ...h.future] }, ops: step.undo };
}

export function redo(h: History): { history: History; ops: SceneOp[] } | null {
  const [step, ...rest] = h.future;
  if (!step) return null;
  return { history: { past: [...h.past, step].slice(-UNDO_CAP), future: rest }, ops: step.redo };
}

/** The clipboard shape (JSON on the system clipboard as `application/x-tatva-canvas`). */
export interface ClipboardData {
  kind: 'tatva-canvas';
  version: 1;
  elements: Omit<SceneElement, 'version'>[];
}

export function copyToClipboard(scene: Scene, ids: readonly string[]): ClipboardData {
  const all = new Set<string>();
  for (const id of ids) for (const x of [id, ...descendantsOf(scene, id)]) all.add(x);
  return {
    kind: 'tatva-canvas',
    version: 1,
    elements: [...all].map((id) => strip(scene.get(id)!)),
  };
}

/** Paste ops: new ids (from `newId`), offset, parents remapped, top-level pieces placed above `topZ`. */
export function pasteOps(
  data: ClipboardData,
  newId: () => string,
  offset: number,
  topZ: number,
): SceneOp[] {
  const ids = new Map(data.elements.map((e) => [e.id, newId()]));
  let z = topZ;
  const ordered = [...data.elements].sort(
    (a, b) =>
      (a.parent_id && ids.has(a.parent_id) ? 1 : 0) - (b.parent_id && ids.has(b.parent_id) ? 1 : 0),
  );
  return ordered.map((e) => {
    const top = !e.parent_id || !ids.has(e.parent_id);
    return {
      op: 'create' as const,
      element: {
        ...e,
        id: ids.get(e.id)!,
        parent_id: top ? null : ids.get(e.parent_id!)!,
        x: top ? e.x + offset : e.x,
        y: top ? e.y + offset : e.y,
        z: top ? (z += 1) : e.z,
      },
    };
  });
}

export function isClipboardData(v: unknown): v is ClipboardData {
  return (
    !!v &&
    typeof v === 'object' &&
    (v as ClipboardData).kind === 'tatva-canvas' &&
    Array.isArray((v as ClipboardData).elements)
  );
}

// ---- field merge (server) -----------------------------------------------------------------------

/**
 * G-13 task 5: an update made against an older document version is merged when no element field it
 * changes was changed since (by another writer); otherwise it is a conflict for that element and field.
 * `changedSince` maps element id to the fields written after `base_version`.
 */
export function conflicts(
  ops: readonly SceneOp[],
  changedSince: ReadonlyMap<string, ReadonlySet<string>>,
): { id: string; field: string }[] {
  const out: { id: string; field: string }[] = [];
  for (const o of ops) {
    if (o.op === 'create') continue;
    const changed = changedSince.get(o.id);
    if (!changed) continue;
    if (o.op === 'delete') {
      out.push({ id: o.id, field: '*' });
      continue;
    }
    const fields = o.op === 'reorder' ? ['z'] : Object.keys(o.fields);
    for (const f of fields)
      if (changed.has(f) || changed.has('*')) out.push({ id: o.id, field: f });
  }
  return out;
}

// ---- A4 board mapping ---------------------------------------------------------------------------

export interface BoardPlacementLike {
  id: string;
  kind: 'item' | 'label';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  item_id?: string;
  crop?: unknown;
  text?: string;
  font?: string;
  size?: string;
  colour?: string;
  align?: string;
  caption?: boolean;
}

/**
 * Maps one A4 board's placements to elements inside one frame of the page size. Items become images
 * (or products where the board item is a catalogue product), labels become text with the same font,
 * size, colour token and alignment. An unknown placement kind is skipped and returned in `skipped`.
 */
export function boardToElements(
  page: { w: number; h: number },
  placements: readonly BoardPlacementLike[],
  items: ReadonlyMap<
    string,
    { kind: 'image' | 'product'; file_id: string | null; product_id?: string | null }
  >,
  newId: () => string,
): { elements: Omit<SceneElement, 'version'>[]; skipped: string[] } {
  const frame = newId();
  const elements: Omit<SceneElement, 'version'>[] = [
    {
      id: frame,
      type: 'frame',
      parent_id: null,
      z: 0,
      x: 0,
      y: 0,
      w: page.w,
      h: page.h,
      rotation: 0,
      props: { name: 'A4 page', clip: true },
      locked: false,
    },
  ];
  const skipped: string[] = [];
  placements.forEach((p, i) => {
    const base = {
      id: newId(),
      parent_id: frame,
      z: i + 1,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      rotation: p.rotation ?? 0,
      locked: false,
    };
    if (p.kind === 'item' && p.item_id) {
      const item = items.get(p.item_id);
      if (!item) return void skipped.push(p.id);
      elements.push({
        ...base,
        type: item.kind,
        props: {
          board_item_id: p.item_id,
          file_id: item.file_id,
          crop: p.crop ?? null,
          caption: p.caption ?? false,
          ...(item.product_id ? { product_id: item.product_id } : {}),
        },
      });
    } else if (p.kind === 'label') {
      elements.push({
        ...base,
        type: 'text',
        props: {
          text: p.text ?? '',
          font: p.font ?? 'body',
          size: p.size ?? 'm',
          colour: p.colour ?? 'ink',
          align: p.align ?? 'left',
        },
      });
    } else skipped.push(p.id);
  });
  return { elements, skipped };
}

export * from './interior';
export * from './svg';
export * from './ydoc';
