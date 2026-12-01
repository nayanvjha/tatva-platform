import type { CanvasElement, CanvasOp } from '@tatva/contracts';
import { scene } from '@tatva/core';

/**
 * G-17: the phone editor's document state, the same machine as the web (`apps/web/.../doc-state.ts`):
 * local changes apply at once and wait in `pending` until a save sends them against `version`; the
 * retry ladder is the A4 editor's (2 s, 5 s, 15 s, then "Saved on this phone"); a conflict keeps the
 * local ops for the dialog. Undo and redo come from `@tatva/core` `scene`.
 */
export const SAVE_DEBOUNCE_MS = 1000;
export const RETRY_MS = [2000, 5000, 15000] as const;

export interface PhoneDoc {
  scene: Map<string, scene.SceneElement>;
  files: Map<string, string | null>;
  version: number;
  pending: CanvasOp[];
  sending: CanvasOp[];
  history: scene.History;
  retries: number;
  status: 'saved' | 'unsaved' | 'saving' | 'offline' | 'conflict';
}

export const SAVE_WORDS: Record<PhoneDoc['status'], string> = {
  saved: 'Saved',
  unsaved: 'Saving soon',
  saving: 'Saving',
  offline: 'Saved on this phone',
  conflict: 'This design changed on another device',
};

const strip = ({ file_id: _f, ...rest }: CanvasElement): scene.SceneElement => rest;

export function fromServer(
  version: number,
  elements: readonly CanvasElement[],
  pending: CanvasOp[] = [],
): PhoneDoc {
  let sc = scene.sceneFrom(elements.map(strip));
  try {
    sc = scene.applyOps(sc, pending);
  } catch {
    pending = [];
  }
  return {
    scene: sc,
    files: new Map(elements.map((e) => [e.id, e.file_id])),
    version,
    pending,
    sending: [],
    history: scene.emptyHistory(),
    retries: 0,
    status: pending.length ? 'unsaved' : 'saved',
  };
}

export function change(s: PhoneDoc, ops: scene.SceneOp[], record = true): PhoneDoc {
  if (!ops.length) return s;
  const inverse = scene.inverseOps(s.scene, ops);
  return {
    ...s,
    scene: scene.applyOps(s.scene, ops),
    pending: [...s.pending, ...(ops as CanvasOp[])],
    history: record ? scene.record(s.history, { undo: inverse, redo: ops }) : s.history,
    status: s.status === 'conflict' ? 'conflict' : 'unsaved',
  };
}

/** W2.01: a step whose targets are gone applies what still can and never throws (AC-02). */
export function undo(s: PhoneDoc): PhoneDoc {
  const u = scene.undo(s.history);
  return u ? { ...change(s, scene.playable(s.scene, u.ops), false), history: u.history } : s;
}
export function redo(s: PhoneDoc): PhoneDoc {
  const r = scene.redo(s.history);
  return r ? { ...change(s, scene.playable(s.scene, r.ops), false), history: r.history } : s;
}

export function beginSave(s: PhoneDoc): {
  state: PhoneDoc;
  batch: { base_version: number; ops: CanvasOp[] } | null;
} {
  if (!s.pending.length || s.sending.length || s.status === 'conflict')
    return { state: s, batch: null };
  return {
    state: { ...s, sending: s.pending, pending: [], status: 'saving' },
    batch: { base_version: s.version, ops: s.pending },
  };
}
export const saved = (s: PhoneDoc, version: number): PhoneDoc => ({
  ...s,
  version,
  sending: [],
  retries: 0,
  status: s.pending.length ? 'unsaved' : 'saved',
});
export function saveFailed(s: PhoneDoc): PhoneDoc {
  const retries = s.retries + 1;
  return {
    ...s,
    pending: [...s.sending, ...s.pending],
    sending: [],
    retries,
    status: retries > RETRY_MS.length ? 'offline' : 'unsaved',
  };
}
export const retryDelay = (s: PhoneDoc): number | null =>
  s.retries >= 1 && s.retries <= RETRY_MS.length ? RETRY_MS[s.retries - 1]! : null;
export const conflicted = (s: PhoneDoc): PhoneDoc => ({
  ...s,
  pending: [...s.sending, ...s.pending],
  sending: [],
  status: 'conflict',
});
/** "Keep mine": resend on the server's current version. "Use theirs": reload from the server. */
export const keepMine = (s: PhoneDoc, serverVersion: number): PhoneDoc => ({
  ...s,
  version: serverVersion,
  status: 'unsaved',
});

/** The ops that line up the selection: left, centre or top edges (one undo step). */
export function alignOps(
  s: PhoneDoc,
  ids: readonly string[],
  to: 'left' | 'centre' | 'top',
): scene.SceneOp[] {
  const els = ids
    .map((id) => s.scene.get(id))
    .filter((e): e is scene.SceneElement => !!e && !e.locked);
  if (els.length < 2) return [];
  if (to === 'left') {
    const x = Math.min(...els.map((e) => e.x));
    return els.filter((e) => e.x !== x).map((e) => ({ op: 'update', id: e.id, fields: { x } }));
  }
  if (to === 'top') {
    const y = Math.min(...els.map((e) => e.y));
    return els.filter((e) => e.y !== y).map((e) => ({ op: 'update', id: e.id, fields: { y } }));
  }
  const cx = els.reduce((n, e) => n + e.x + e.w / 2, 0) / els.length;
  return els.map((e) => ({ op: 'update', id: e.id, fields: { x: Math.round(cx - e.w / 2) } }));
}

/** Evenly spaced across, by left edge (three or more). */
export function distributeOps(s: PhoneDoc, ids: readonly string[]): scene.SceneOp[] {
  const els = ids
    .map((id) => s.scene.get(id))
    .filter((e): e is scene.SceneElement => !!e && !e.locked)
    .sort((a, b) => a.x - b.x);
  if (els.length < 3) return [];
  const first = els[0]!.x;
  const step = (els.at(-1)!.x - first) / (els.length - 1);
  return els
    .slice(1, -1)
    .map((e, i) => ({ op: 'update', id: e.id, fields: { x: Math.round(first + step * (i + 1)) } }));
}
