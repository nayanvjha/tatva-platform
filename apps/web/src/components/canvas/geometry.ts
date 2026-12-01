import { scene } from '@tatva/core';

/**
 * G-13 gap close: the editor's small geometry helpers (marquee, axis lock, align and distribute as
 * ops, grid lines, the inspector's box fields and Alt+drag duplicate). Pure, tested alone; the
 * editor turns their ops into one change each, so every action is one undo step.
 */
export const GRID_STEP = 20;

/** The box between two points, whichever way the drag went. */
export function normRect(a: { x: number; y: number }, b: { x: number; y: number }): scene.Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

/**
 * What a marquee selects: the selectable element (outermost group) of every element the box meets,
 * leaving out locked elements. `sc` is the scene already without hidden elements.
 */
export function marqueeSelect(sc: scene.Scene, box: scene.Rect): string[] {
  const out: string[] = [];
  for (const e of scene.drawOrder(sc)) {
    if (e.type === 'group') continue;
    const r = scene.absoluteRect(sc, e.id);
    if (!r || !scene.intersects(r, box)) continue;
    // A child of a frame is selected by itself; a frame's children do not pull the frame in.
    const pick = scene.selectable(sc, e.id);
    if (sc.get(pick)?.locked || out.includes(pick)) continue;
    out.push(pick);
  }
  // A frame whose child was picked, and the frame itself, would both move: keep the outermost.
  return out.filter((id) => !out.some((o) => o !== id && scene.descendantsOf(sc, o).includes(id)));
}

/** Shift+drag: keep only the larger of the two moves. */
export function axisLock(dx: number, dy: number): { dx: number; dy: number } {
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy };
}

type Placed = { id: string; x: number; y: number };

/** Turns new absolute positions into update ops on the elements' own (parent-relative) x and y. */
function toOps(sc: scene.Scene, placed: Placed[]): scene.SceneOp[] {
  const ops: scene.SceneOp[] = [];
  for (const p of placed) {
    const el = sc.get(p.id);
    const abs = scene.absoluteRect(sc, p.id);
    if (!el || !abs) continue;
    const x = Math.round(el.x + (p.x - abs.x));
    const y = Math.round(el.y + (p.y - abs.y));
    if (x === el.x && y === el.y) continue;
    ops.push({ op: 'update', id: p.id, fields: { x, y } });
  }
  return ops;
}

function rectsOf(sc: scene.Scene, ids: readonly string[]) {
  return ids
    .filter((id) => sc.has(id) && !sc.get(id)!.locked)
    .map((id) => ({ id, ...scene.absoluteRect(sc, id)! }));
}

/** Align two or more unlocked elements on the selection's bounds. */
export function alignOps(sc: scene.Scene, ids: readonly string[], how: scene.Align) {
  const rects = rectsOf(sc, ids);
  if (rects.length < 2) return [];
  return toOps(sc, scene.align(rects, how));
}

/** Equal gaps between three or more unlocked elements. */
export function distributeOps(sc: scene.Scene, ids: readonly string[], axis: 'x' | 'y') {
  const rects = rectsOf(sc, ids);
  if (rects.length < 3) return [];
  return toOps(sc, scene.distribute(rects, axis));
}

/** Grid line positions covering a viewport; the step doubles until at most `max` lines per axis. */
export function gridLines(
  view: scene.Rect,
  step = GRID_STEP,
  max = 200,
): { xs: number[]; ys: number[]; step: number } {
  let s = step;
  while (view.w / s > max || view.h / s > max) s *= 2;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = Math.floor(view.x / s) * s; x <= view.x + view.w; x += s) xs.push(x);
  for (let y = Math.floor(view.y / s) * s; y <= view.y + view.h; y += s) ys.push(y);
  return { xs, ys, step: s };
}

export type BoxField = 'x' | 'y' | 'w' | 'h' | 'rotation';

/** The inspector's one op for a typed value, or null when it is not a number or does not change. */
export function boxEdit(
  el: scene.SceneElement,
  field: BoxField,
  raw: string,
): scene.SceneOp | null {
  if (el.locked || raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  let v = Math.round(n);
  if (field === 'w' || field === 'h') v = Math.min(1_000_000, Math.max(1, v));
  if (field === 'rotation') v = Math.max(-360, Math.min(360, v));
  if (v === el[field]) return null;
  return { op: 'update', id: el.id, fields: { [field]: v } };
}

/**
 * Alt+drag: copies of `ids` (with their children) moved by `dx`, `dy`, stacked above everything at the
 * top level; the originals stay where they were. Returns the ops and the new top-level ids.
 */
export function dragDuplicateOps(
  sc: scene.Scene,
  ids: readonly string[],
  dx: number,
  dy: number,
  newId: () => string,
): { ops: scene.SceneOp[]; created: string[] } {
  const live = ids.filter((id) => sc.has(id));
  if (!live.length) return { ops: [], created: [] };
  const top = scene.childrenOf(sc, null).at(-1)?.z ?? 0;
  const ops = scene.pasteOps(scene.copyToClipboard(sc, live), newId, 0, top).map((o) => {
    if (o.op !== 'create' || o.element.parent_id) return o;
    // Only top-level elements drag, so a top-level copy's x and y are already absolute.
    return {
      ...o,
      element: { ...o.element, x: Math.round(o.element.x + dx), y: Math.round(o.element.y + dy) },
    };
  });
  const created = ops
    .filter((o): o is Extract<scene.SceneOp, { op: 'create' }> => o.op === 'create')
    .filter((o) => !o.element.parent_id)
    .map((o) => o.element.id);
  return { ops, created };
}

/**
 * G-14 gap: the presentation frame preset. A title block along the bottom of a frame: the frame's
 * name, the canvas or project name, today's date, and an empty notes box, all children of the frame
 * (positions are relative to it) and placed above its other children, in one undoable step.
 */
export function titleBlockOps(
  frame: { id: string; w: number; h: number; props: Record<string, unknown> },
  topZ: number,
  words: { project: string; date: string },
  newId: () => string = () => crypto.randomUUID(),
) {
  const margin = 24;
  const bandH = Math.min(160, Math.max(96, Math.round(frame.h * 0.16)));
  const y = frame.h - margin - bandH;
  const leftW = Math.round((frame.w - margin * 3) * 0.55);
  const rightW = frame.w - margin * 3 - leftW;
  const name =
    typeof frame.props.name === 'string' && frame.props.name.trim()
      ? frame.props.name.trim()
      : 'Presentation';
  const base = { parent_id: frame.id, rotation: 0, locked: false };
  const el = (
    i: number,
    e: {
      type: 'text' | 'sticky';
      x: number;
      y: number;
      w: number;
      h: number;
      props: Record<string, unknown>;
    },
  ) => ({
    op: 'create' as const,
    element: { ...base, ...e, id: newId(), z: topZ + 1 + i },
  });
  return [
    el(0, {
      type: 'text',
      x: margin,
      y,
      w: leftW,
      h: 40,
      props: { text: name.slice(0, 120), font: 'display', size: 'l', colour: 'ink' },
    }),
    el(1, {
      type: 'text',
      x: margin,
      y: y + 48,
      w: leftW,
      h: 24,
      props: { text: words.project.slice(0, 120), size: 'm', colour: 'muted' },
    }),
    el(2, {
      type: 'text',
      x: margin,
      y: y + 76,
      w: leftW,
      h: 20,
      props: { text: words.date, size: 's', colour: 'muted' },
    }),
    el(3, {
      type: 'sticky',
      x: margin * 2 + leftW,
      y,
      w: rightW,
      h: bandH,
      props: { text: 'Notes', colour: 'sand' },
    }),
  ];
}

/**
 * Scenario 2 W2.01: what a dragged item snaps to. Its siblings (items with the same parent), and for an
 * item inside a frame the frame's own box in the frame's coordinates, so a photo lines up with the
 * frame's edges. Coordinates are the item's own space (relative to its frame).
 */
export function snapTargets(
  drawn: ReadonlyMap<string, scene.SceneElement>,
  e: scene.SceneElement,
): scene.Rect[] {
  const out: scene.Rect[] = [...drawn.values()]
    .filter((o) => o.id !== e.id && o.parent_id === e.parent_id)
    .map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h }));
  const parent = e.parent_id ? drawn.get(e.parent_id) : undefined;
  if (parent?.type === 'frame') out.push({ x: 0, y: 0, w: parent.w, h: parent.h });
  return out;
}
