import {
  alignBoxes,
  alignToPage,
  arrange,
  boxForCrop,
  clampInsets,
  clampToPasteboard,
  defaultBox,
  distribute,
  duplicateBox,
  emptyCanvas,
  reorient,
  type AlignEdge,
  type ArrangeAction,
  type Box,
  type CanvasBackground,
  type CanvasDoc,
  type CanvasOrientation,
  type CropInsets,
  type LabelPlacement,
  type Placement,
} from '@tatva/core';

/**
 * B-04 editor state (A4-PLAN section 7, D-A4-25): the canvas document, its undo and redo history
 * and the selection. Pure: ids for new placements come in the action, so tests can replay any
 * sequence. Selection, zoom and pan are never history; every content action is one step, capped
 * at `undoLimit` (`limits.boards.undo_steps`, D-A4-06).
 */
export interface EditorState {
  doc: CanvasDoc;
  past: CanvasDoc[];
  future: CanvasDoc[];
  selected: string[];
  /** "Select several" mode: taps add and remove instead of replacing the selection. */
  multi: boolean;
  undoLimit: number;
  /** The placement an undo or redo changed: its frame flashes once (prompt 62.1). */
  flash: string | null;
  /** Bumped by every content change; the save machine watches it. */
  revision: number;
}

export type LabelFields = Pick<LabelPlacement, 'text' | 'font' | 'size' | 'colour' | 'align'>;

export type EditorAction =
  | { type: 'load'; doc: CanvasDoc; undoLimit?: number }
  | { type: 'replace'; doc: CanvasDoc }
  | { type: 'place'; placement: Placement }
  | { type: 'select'; id: string }
  | { type: 'selectOnly'; id: string }
  | { type: 'deselect' }
  | { type: 'setMulti'; on: boolean }
  | { type: 'move'; ids: string[]; dx: number; dy: number }
  | { type: 'setBox'; id: string; box: Box }
  | { type: 'crop'; id: string; crop: CropInsets | null; imageAspect: number }
  | { type: 'arrange'; action: ArrangeAction }
  | { type: 'align'; edge: AlignEdge; to: 'page' | 'each' }
  | { type: 'distribute'; axis: 'x' | 'y' }
  | { type: 'duplicate'; newIds: string[] }
  | { type: 'remove'; ids?: string[] }
  | { type: 'resetSize'; id: string; aspect: number }
  | { type: 'setKeepProportions'; id: string; on: boolean }
  | { type: 'setCaption'; id: string; on: boolean }
  | { type: 'editLabel'; id: string; fields: LabelFields; h?: number }
  | { type: 'setBackground'; background: CanvasBackground }
  | { type: 'setOrientation'; orientation: CanvasOrientation }
  | { type: 'undo' }
  | { type: 'redo' };

export const DEFAULT_UNDO_LIMIT = 50;

export function initialEditor(
  doc: CanvasDoc = emptyCanvas(),
  undoLimit = DEFAULT_UNDO_LIMIT,
): EditorState {
  return {
    doc,
    past: [],
    future: [],
    selected: [],
    multi: false,
    undoLimit,
    flash: null,
    revision: 0,
  };
}

/** Records `next` as one content step (no step when nothing changed). */
function commit(state: EditorState, next: CanvasDoc, selected = state.selected): EditorState {
  if (next === state.doc) return state;
  const past = [...state.past, state.doc];
  while (past.length > state.undoLimit) past.shift();
  return {
    ...state,
    doc: next,
    past,
    future: [],
    selected: selected.filter((id) => next.placements.some((p) => p.id === id)),
    flash: null,
    revision: state.revision + 1,
  };
}

function mapPlacements(
  doc: CanvasDoc,
  ids: ReadonlySet<string>,
  f: (p: Placement) => Placement,
): CanvasDoc {
  let changed = false;
  const placements = doc.placements.map((p) => {
    if (!ids.has(p.id)) return p;
    const n = f(p);
    if (n !== p) changed = true;
    return n;
  });
  return changed ? { ...doc, placements } : doc;
}

function withBox<T extends Placement>(p: T, box: Box, orientation: CanvasOrientation): T {
  return { ...p, ...clampToPasteboard(box, orientation) };
}

/** The first placement that differs between two documents (for the undo flash). */
export function changedPlacement(a: CanvasDoc, b: CanvasDoc): string | null {
  const byId = new Map(a.placements.map((p) => [p.id, p]));
  for (const p of b.placements) {
    const old = byId.get(p.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(p)) return p.id;
  }
  for (const p of a.placements) if (!b.placements.some((q) => q.id === p.id)) return p.id;
  return null;
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const { doc } = state;
  const sel = new Set(state.selected);
  switch (action.type) {
    case 'load':
      return initialEditor(action.doc, action.undoLimit ?? state.undoLimit);
    case 'replace':
      return { ...initialEditor(action.doc, state.undoLimit), revision: state.revision };
    case 'place':
      return commit(state, { ...doc, placements: [...doc.placements, action.placement] }, [
        action.placement.id,
      ]);
    case 'select': {
      if (!doc.placements.some((p) => p.id === action.id)) return state;
      if (!state.multi) return { ...state, selected: [action.id], flash: null };
      const next = sel.has(action.id)
        ? state.selected.filter((id) => id !== action.id)
        : [...state.selected, action.id];
      return { ...state, selected: next, flash: null };
    }
    case 'selectOnly':
      if (!doc.placements.some((p) => p.id === action.id)) return state;
      return { ...state, selected: [action.id], flash: null };
    case 'deselect':
      return state.selected.length === 0 ? state : { ...state, selected: [], flash: null };
    case 'setMulti':
      return {
        ...state,
        multi: action.on,
        selected: action.on ? state.selected : state.selected.slice(0, 1),
      };
    case 'move': {
      if (action.dx === 0 && action.dy === 0) return state;
      const ids = new Set(action.ids);
      return commit(
        state,
        mapPlacements(doc, ids, (p) =>
          withBox(p, { ...p, x: p.x + action.dx, y: p.y + action.dy }, doc.orientation),
        ),
      );
    }
    case 'setBox':
      return commit(
        state,
        mapPlacements(doc, new Set([action.id]), (p) =>
          p.x === action.box.x &&
          p.y === action.box.y &&
          p.w === action.box.w &&
          p.h === action.box.h
            ? p
            : withBox(p, action.box, doc.orientation),
        ),
      );
    case 'crop':
      return commit(
        state,
        mapPlacements(doc, new Set([action.id]), (p) => {
          if (p.kind !== 'item') return p;
          const crop = action.crop ? clampInsets(action.crop) : null;
          const box = boxForCrop(p, action.imageAspect, crop);
          return withBox({ ...p, crop }, box, doc.orientation);
        }),
      );
    case 'arrange': {
      if (state.selected.length === 0) return state;
      const placements = arrange(doc.placements, state.selected, action.action);
      const same = placements.every((p, i) => p === doc.placements[i]);
      return same ? state : commit(state, { ...doc, placements });
    }
    case 'align': {
      const picked = doc.placements.filter((p) => sel.has(p.id));
      if (picked.length === 0) return state;
      const moved =
        action.to === 'page' || picked.length === 1
          ? picked.map((p) => alignToPage(p, action.edge, doc.orientation))
          : alignBoxes(picked, action.edge);
      const byId = new Map(moved.map((p) => [p.id, p]));
      return commit(
        state,
        mapPlacements(doc, sel, (p) => {
          const m = byId.get(p.id)!;
          return m.x === p.x && m.y === p.y ? p : m;
        }),
      );
    }
    case 'distribute': {
      const picked = doc.placements.filter((p) => sel.has(p.id));
      if (picked.length < 3) return state;
      const byId = new Map(distribute(picked, action.axis).map((p) => [p.id, p]));
      return commit(
        state,
        mapPlacements(doc, sel, (p) => {
          const m = byId.get(p.id)!;
          return m.x === p.x && m.y === p.y ? p : m;
        }),
      );
    }
    case 'duplicate': {
      const picked = doc.placements.filter((p) => sel.has(p.id));
      if (picked.length === 0 || action.newIds.length < picked.length) return state;
      const copies = picked.map((p, i) => ({
        ...withBox(p, duplicateBox(p), doc.orientation),
        id: action.newIds[i]!,
      }));
      return commit(
        state,
        { ...doc, placements: [...doc.placements, ...copies] },
        copies.map((c) => c.id),
      );
    }
    case 'remove': {
      const ids = new Set(action.ids ?? state.selected);
      if (ids.size === 0) return state;
      const placements = doc.placements.filter((p) => !ids.has(p.id));
      if (placements.length === doc.placements.length) return state;
      return commit(state, { ...doc, placements }, []);
    }
    case 'resetSize':
      return commit(
        state,
        mapPlacements(doc, new Set([action.id]), (p) => {
          const fresh = defaultBox(action.aspect, doc.orientation, {
            x: p.x + p.w / 2,
            y: p.y + p.h / 2,
          });
          const reset = p.kind === 'item' ? { ...p, crop: null } : p;
          return withBox(
            reset,
            { ...fresh, x: p.x + (p.w - fresh.w) / 2, y: p.y + (p.h - fresh.h) / 2 },
            doc.orientation,
          );
        }),
      );
    case 'setKeepProportions':
      return commit(
        state,
        mapPlacements(doc, new Set([action.id]), (p) =>
          p.kind === 'item' && p.keep_proportions !== action.on
            ? { ...p, keep_proportions: action.on }
            : p,
        ),
      );
    case 'setCaption':
      return commit(
        state,
        mapPlacements(doc, new Set([action.id]), (p) =>
          p.caption === action.on ? p : { ...p, caption: action.on },
        ),
      );
    case 'editLabel':
      return commit(
        state,
        mapPlacements(doc, new Set([action.id]), (p) =>
          p.kind === 'label' ? { ...p, ...action.fields, h: action.h ?? p.h } : p,
        ),
      );
    case 'setBackground':
      return doc.background === action.background
        ? state
        : commit(state, { ...doc, background: action.background });
    case 'setOrientation':
      return doc.orientation === action.orientation
        ? state
        : commit(state, reorient(doc, action.orientation).doc);
    case 'undo': {
      const prev = state.past.at(-1);
      if (!prev) return state;
      return {
        ...state,
        doc: prev,
        past: state.past.slice(0, -1),
        future: [state.doc, ...state.future],
        selected: state.selected.filter((id) => prev.placements.some((p) => p.id === id)),
        flash: changedPlacement(state.doc, prev),
        revision: state.revision + 1,
      };
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...state,
        doc: next,
        past: [...state.past, state.doc],
        future: state.future.slice(1),
        selected: state.selected.filter((id) => next.placements.some((p) => p.id === id)),
        flash: changedPlacement(state.doc, next),
        revision: state.revision + 1,
      };
    }
  }
}

/** A new client placement id (D-A4-24): `p_` and 10 base-36 characters. */
export function newPlacementId(random: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 10; i++) s += Math.floor(random() * 36).toString(36);
  return `p_${s}`;
}
