import { scene } from '@tatva/core';
import type { CanvasElement, CanvasOp } from '@tatva/contracts';

/**
 * G-13 task 5: the editor's document state, kept apart from React and Konva so it is tested alone.
 * Local changes apply at once (optimistic), join the undo history (200 steps, a target) and wait in
 * `pending` until a save sends them against `version`. A saved batch drops what it carried; a
 * conflict keeps the local ops and records the server's rows for the dialog. Save timing: about 1 s
 * after the last change; on failure retry after 2 s, 5 s and 15 s, then "Saved on this device" until
 * the next change or Retry.
 */
export const SAVE_DEBOUNCE_MS = 1000;
export const RETRY_MS = [2000, 5000, 15000] as const;

export interface DocState {
  scene: Map<string, scene.SceneElement>;
  version: number;
  pending: CanvasOp[];
  /** Ops in flight (sent, not answered). */
  sending: CanvasOp[];
  history: scene.History;
  retries: number;
  status: 'saved' | 'unsaved' | 'saving' | 'offline' | 'conflict';
  conflict: {
    fields: { id: string; field: string }[];
    theirs: CanvasElement[];
    version: number;
  } | null;
}

export const fromServer = (version: number, elements: readonly CanvasElement[]): DocState => ({
  scene: scene.sceneFrom(elements.map(toScene)),
  version,
  pending: [],
  sending: [],
  history: scene.emptyHistory(),
  retries: 0,
  status: 'saved',
  conflict: null,
});

export function toScene(e: CanvasElement): scene.SceneElement {
  const { file_id: _f, ...rest } = e;
  return rest;
}

/** A local change: apply, record undo (unless it is an undo or redo itself), queue for the server. */
export function change(s: DocState, ops: scene.SceneOp[], o: { record?: boolean } = {}): DocState {
  if (!ops.length) return s;
  const inverse = scene.inverseOps(s.scene, ops);
  const next = scene.applyOps(s.scene, ops);
  return {
    ...s,
    scene: next,
    pending: [...s.pending, ...(ops as CanvasOp[])],
    history: o.record === false ? s.history : scene.record(s.history, { undo: inverse, redo: ops }),
    status: s.status === 'conflict' ? 'conflict' : 'unsaved',
  };
}

/** W2.01: a step whose targets are gone applies what still can and never throws (AC-02). */
export function undoStep(s: DocState): DocState {
  const u = scene.undo(s.history);
  if (!u) return s;
  return { ...change(s, scene.playable(s.scene, u.ops), { record: false }), history: u.history };
}

export function redoStep(s: DocState): DocState {
  const r = scene.redo(s.history);
  if (!r) return s;
  return { ...change(s, scene.playable(s.scene, r.ops), { record: false }), history: r.history };
}

/** Starts a save: the pending ops move to `sending`. */
export function beginSave(s: DocState): {
  state: DocState;
  batch: { base_version: number; ops: CanvasOp[] } | null;
} {
  if (!s.pending.length || s.sending.length || s.status === 'conflict')
    return { state: s, batch: null };
  return {
    state: { ...s, sending: s.pending, pending: [], status: 'saving' },
    batch: { base_version: s.version, ops: s.pending },
  };
}

/** The server applied the batch: take its version; anything changed meanwhile stays pending. */
export function saved(s: DocState, version: number): DocState {
  return { ...s, version, sending: [], retries: 0, status: s.pending.length ? 'unsaved' : 'saved' };
}

/** The save failed (network or 5xx): put the ops back in front; the caller waits `RETRY_MS[retries]`. */
export function saveFailed(s: DocState): DocState {
  const retries = s.retries + 1;
  return {
    ...s,
    pending: [...s.sending, ...s.pending],
    sending: [],
    retries,
    status: retries > RETRY_MS.length ? 'offline' : 'unsaved',
  };
}

export const retryDelay = (s: DocState): number | null =>
  s.retries >= 1 && s.retries <= RETRY_MS.length ? RETRY_MS[s.retries - 1]! : null;

/** 409: the same field of the same element changed elsewhere. Local state stays; the dialog decides. */
export function conflicted(
  s: DocState,
  details: {
    version: number;
    conflicts: { id: string; field: string }[];
    elements: CanvasElement[];
  },
): DocState {
  return {
    ...s,
    pending: [...s.sending, ...s.pending],
    sending: [],
    status: 'conflict',
    conflict: { fields: details.conflicts, theirs: details.elements, version: details.version },
  };
}

/** "Keep mine": resend everything over the server's version (my fields win). */
export function keepMine(s: DocState): DocState {
  if (!s.conflict) return s;
  return { ...s, version: s.conflict.version, conflict: null, status: 'unsaved' };
}

/** "Keep theirs": take their rows for the clashing elements and drop my ops on those fields. */
export function keepTheirs(s: DocState): DocState {
  if (!s.conflict) return s;
  const clash = new Set(s.conflict.fields.map((c) => c.id));
  const next = new Map(s.scene);
  for (const e of s.conflict.theirs) next.set(e.id, toScene(e));
  const pending = s.pending.filter((o) => o.op === 'create' || !clash.has(o.id));
  return {
    ...s,
    scene: next,
    version: s.conflict.version,
    pending,
    conflict: null,
    status: pending.length ? 'unsaved' : 'saved',
  };
}

/**
 * Scenario 2 W2.01 (AC-07): the undo step of an import the server placed. Undo deletes the placed
 * top-level items (their children go with them); redo places them again.
 */
export function importStep(created: readonly CanvasElement[]): scene.HistoryStep {
  const ids = new Set(created.map((e) => e.id));
  const top = created.filter((e) => !e.parent_id || !ids.has(e.parent_id));
  return {
    undo: top.map((e) => ({ op: 'delete' as const, id: e.id })),
    redo: created.map((e) => {
      const { version: _v, ...element } = toScene(e);
      return { op: 'create' as const, element };
    }),
  };
}

/** W2.01 (AC-04): live mode says Saved only once the realtime server has acknowledged everything. */
export const liveSaveWords = (unsynced: number): string => (unsynced > 0 ? 'Saving' : 'Saved live');

/** The words for the save state (002 spec 7.4). */
export const SAVE_WORDS: Record<DocState['status'], string> = {
  saved: 'Saved',
  unsaved: 'Saving soon',
  saving: 'Saving',
  offline: 'Saved on this device',
  conflict: 'Someone else changed this at the same time',
};
