import type { Lock, PlanConversationTurn, PlanScene } from '@tatva/contracts';
import { writePlanConversation, writePlanLocks } from './conversation/draft-store';
import { savePlan, type SaveResult } from './store';

/**
 * BF-073 (item 8; D-BF-0733, REVIEW): the one way the editor saves a design. `saveProject` is
 * asynchronous, keeps one save in flight and queues only the latest state behind it: a state that
 * is replaced before its turn is never written, and its caller gets the result of the save that
 * replaced it. Today it writes the plan with `savePlan` (BF-080's IndexedDB store, or
 * localStorage), and the locks and any turns through `conversation/draft-store.ts`, the one store
 * of turns and locks (BF-020, BF-070). BF-080 or a later project file can replace the storage
 * behind `SaveStore` without touching the queue.
 */

export interface ProjectState {
  plan: PlanScene;
  /** The locks in force (the design history's present entry); omitted: not written. */
  locks?: readonly Lock[];
  /** Conversation turns to write through `draft-store.ts`; omitted: not written. */
  turns?: readonly PlanConversationTurn[];
}

/** Where a project is written; swapped in tests, and later by a project file. */
export interface SaveStore {
  savePlan: (id: string, plan: PlanScene) => Promise<SaveResult>;
  /** False when the browser would not keep them. */
  saveLocks: (id: string, locks: readonly Lock[]) => boolean;
  saveTurns: (id: string, turns: readonly PlanConversationTurn[]) => boolean;
}

export const DEVICE_STORE: SaveStore = {
  savePlan,
  saveLocks: (id, locks) => writePlanLocks(id, [...locks]),
  saveTurns: (id, turns) => writePlanConversation(id, { turns: [...turns] }),
};

const NOT_KEPT: SaveResult = {
  ok: false,
  reason: 'The design could not be saved in this browser.',
  code: 'failed',
};

/** What the save status shows (`saving` while a save is in flight or queued). */
export type SaveQueueState = 'idle' | 'saving' | 'saved' | 'failed';

export interface SaveQueue {
  saveProject: (id: string, state: ProjectState) => Promise<SaveResult>;
  /** Saves the last state asked for again (after a failure). Resolves ok when nothing is due. */
  retry: () => Promise<SaveResult>;
  state: () => SaveQueueState;
  /** The last result, or null before the first save. */
  last: () => SaveResult | null;
  /** The state last given to `saveProject` (what Retry writes). */
  latest: () => { id: string; state: ProjectState } | null;
}

interface Job {
  id: string;
  state: ProjectState;
  waiters: ((r: SaveResult) => void)[];
}

export function createSaveQueue(store: SaveStore = DEVICE_STORE): SaveQueue {
  let running = false;
  let queued: Job | null = null;
  let latest: { id: string; state: ProjectState } | null = null;
  let last: SaveResult | null = null;

  const write = async ({ id, state }: Job): Promise<SaveResult> => {
    let r: SaveResult;
    try {
      r = await store.savePlan(id, state.plan);
    } catch {
      r = NOT_KEPT;
    }
    if (!r.ok) return r;
    try {
      if (state.locks && !store.saveLocks(id, state.locks)) return NOT_KEPT;
      if (state.turns && !store.saveTurns(id, state.turns)) return NOT_KEPT;
    } catch {
      return NOT_KEPT;
    }
    return r;
  };

  const pump = async () => {
    if (running) return;
    running = true;
    try {
      while (queued) {
        const job = queued;
        queued = null;
        const r = await write(job);
        last = r;
        for (const w of job.waiters) w(r);
      }
    } finally {
      running = false;
    }
  };

  const saveProject = (id: string, state: ProjectState): Promise<SaveResult> => {
    latest = { id, state };
    return new Promise<SaveResult>((resolve) => {
      // The latest state replaces one still waiting; its callers get the newer save's result.
      queued = queued
        ? { id, state, waiters: [...queued.waiters, resolve] }
        : { id, state, waiters: [resolve] };
      void pump();
    });
  };

  return {
    saveProject,
    retry: () =>
      latest ? saveProject(latest.id, latest.state) : Promise.resolve({ ok: true, at: '' }),
    state: () => (running || queued ? 'saving' : !last ? 'idle' : last.ok ? 'saved' : 'failed'),
    last: () => last,
    latest: () => latest,
  };
}

/** BF-073: the save and failure words (copy deck keys in `design-sheets/copy.md`). */
export const SAFETY_COPY = {
  'save.not_saved': 'Not saved yet. Retry',
  'save.not_saved_short': 'Not saved yet.',
  'save.retry': 'Retry',
  'save.saved_now': 'Saved on this device only',
  'save.saving_change': 'Saving your change',
  'save.kept_not_saved': 'Your change is kept on screen but not saved yet.',
  'save.blocked': 'This browser does not allow saving. Download your design to keep it.',
  'save.get_drawings': 'Get drawings',
  'edit.read_error': 'Something went wrong reading that. Your design is unchanged. Try again.',
} as const;
