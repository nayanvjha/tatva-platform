import {
  HomeProjectDetail,
  PlanDetail,
  type HomeRequirements,
  type Lock,
  type PlanConversationTurn,
  type PlanScene,
} from '@tatva/contracts';
import { memberFetch, type MemberResult } from '@/lib/member-api';
import { createAutosave, REAL_TIMERS, type Autosave, type Timers } from './autosave';
import { writeLink, type AccountLink } from './link';
import { backoffMs, clearOutbox, readOutbox, tooLarge, writeOutbox } from './outbox';

/**
 * DS-010 with BF-081's beginner changes: the account copy of one design. Every edit is still
 * saved in this browser first (BF-080); this writes the newest scene to `PUT /api/v1/plans/:id`
 * on the autosave schedule, keeps it in the outbox while it is not sent, and reports only real
 * states. A stale `base_version` pauses saving until the member picks a version.
 */
export type AccountSaveState =
  | { kind: 'idle' }
  | { kind: 'waiting' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: string }
  | { kind: 'offline' }
  | { kind: 'conflict'; current_version: number | null }
  | { kind: 'limit' }
  | { kind: 'signed_out' }
  | { kind: 'failed'; reason: string; retrying: boolean };

/** DS-010 section 12 words, with BF-081 item 5 for the beginner states. */
export const SYNC_COPY = {
  saved: 'Saved to your account',
  saving: 'Saving',
  waiting: 'Waiting to save',
  offline: 'Not saved yet. It will save when you are back online.',
  conflict: 'Not saved: choose a version',
  limit:
    'This plan has 500 saved versions, the most allowed. Duplicate the plan to keep editing; your latest changes are kept on this device.',
  signed_out: 'You were signed out. Sign in to keep saving.',
  csrf: 'Reload the page to keep saving.',
  invalid: 'Tatva could not read this plan. Undo the last change and try again.',
  gone: 'This plan was deleted or is not in your account.',
  busy: 'Saving is busy. Trying again shortly.',
  server: 'Not saved: Tatva had a problem. Trying again.',
  archived: 'This project is archived. Restore it to make changes.',
  too_large: 'This plan is too large to save (over 2 MB). Remove an underlay or split the plan.',
} as const;

export interface DesignExtras {
  locks: readonly Lock[];
  turns: readonly PlanConversationTurn[];
  requirements: HomeRequirements | null;
}

export interface AccountSync {
  /** A new present state of the design: kept in the outbox and scheduled. */
  push: (scene: PlanScene, extras?: DesignExtras) => void;
  saveNow: () => void;
  state: () => AccountSaveState;
  /** "Keep my changes as a new version": write on top of the account's current version. */
  keepMine: () => Promise<void>;
  /** "Use the other version": the account's scene (the caller keeps a device copy of mine). */
  takeTheirs: () => Promise<PlanScene | null>;
  link: () => AccountLink;
  dispose: () => void;
}

type Fetcher = typeof fetch;

export function createAccountSync(options: {
  planId: string;
  link: AccountLink;
  onState: (s: AccountSaveState) => void;
  timers?: Timers;
  fetcher?: Fetcher;
  /** Skips the autosave debounce and gap (tests). */
  autosave?: { debounceMs?: number; minGapMs?: number };
}): AccountSync {
  const { planId, onState } = options;
  const timers = options.timers ?? REAL_TIMERS;
  let link = options.link;
  let current: AccountSaveState = { kind: 'idle' };
  let attempt = 0;
  let retryTimer: unknown = null;
  let extras: DesignExtras | null = null;
  let extrasSent = '';
  let disposed = false;
  /** DS-011 item 11: the schedule writes `autosave` versions; "Save now" writes a `save`. */
  let nextKind: 'save' | 'autosave' = 'autosave';

  const set = (s: AccountSaveState) => {
    current = s;
    if (!disposed) onState(s);
  };
  const call = <T>(path: string, schema: Parameters<typeof memberFetch<T>>[1], init = {}) =>
    memberFetch<T>(path, schema, init, options.fetcher);

  const saveLink = (next: AccountLink) => {
    link = next;
    writeLink(planId, next);
  };

  const scheduleRetry = () => {
    if (retryTimer !== null) timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      autosave.saveNow();
    }, backoffMs(attempt));
    attempt += 1;
  };

  /** Requirements, turns and locks go to the project record (D-BF-0812) when they changed. */
  const sendExtras = async () => {
    if (!extras || !link.project_id) return;
    const body = {
      requirements: extras.requirements,
      design: { turns: extras.turns.slice(-200), locks: extras.locks.slice(0, 50) },
    };
    const json = JSON.stringify(body);
    if (json === extrasSent) return;
    const r = await call(`/home-projects/${link.project_id}`, HomeProjectDetail, {
      method: 'PATCH',
      body,
    });
    if (r.ok) extrasSent = json;
  };

  const failure = (r: Extract<MemberResult<unknown>, { ok: false }>) => {
    if (r.status === 0) {
      set({ kind: 'offline' });
      scheduleRetry();
      return;
    }
    if (r.code === 'DESIGN_VERSION_CONFLICT') {
      autosave.pause();
      const v = r.details.current_version;
      set({ kind: 'conflict', current_version: typeof v === 'number' ? v : null });
      return;
    }
    if (r.code === 'DESIGN_LIMIT_REACHED') {
      autosave.pause();
      set({ kind: 'limit' });
      return;
    }
    if (r.status === 401) {
      autosave.pause();
      set({ kind: 'signed_out' });
      return;
    }
    if (r.code === 'CSRF_REJECTED') {
      autosave.pause();
      set({ kind: 'failed', reason: SYNC_COPY.csrf, retrying: false });
      return;
    }
    if (r.code === 'PROJECT_ARCHIVED') {
      autosave.pause();
      set({ kind: 'failed', reason: SYNC_COPY.archived, retrying: false });
      return;
    }
    if (r.status === 404) {
      autosave.pause();
      set({ kind: 'failed', reason: SYNC_COPY.gone, retrying: false });
      return;
    }
    if (r.status === 429) {
      set({ kind: 'failed', reason: SYNC_COPY.busy, retrying: true });
      scheduleRetry();
      return;
    }
    if (r.status >= 500) {
      set({ kind: 'failed', reason: SYNC_COPY.server, retrying: true });
      scheduleRetry();
      return;
    }
    autosave.pause();
    set({ kind: 'failed', reason: SYNC_COPY.invalid, retrying: false });
  };

  const save = async () => {
    const entry = readOutbox(planId);
    if (!entry) {
      await sendExtras();
      return;
    }
    if (tooLarge(entry.scene)) {
      set({ kind: 'failed', reason: SYNC_COPY.too_large, retrying: false });
      return;
    }
    set({ kind: 'saving' });
    const r = await call(`/plans/${link.moved_to}`, PlanDetail, {
      method: 'PUT',
      // The client never sends review entries; the server would drop them anyway.
      body: { base_version: link.version, scene: { ...entry.scene, reviews: [] }, kind: nextKind },
    });
    nextKind = 'autosave';
    if (!r.ok) return failure(r);
    attempt = 0;
    saveLink({ ...link, version: r.data.current_version });
    // Only the scene that was sent leaves the outbox; a newer one waits for the next round.
    const now = readOutbox(planId);
    if (now && now.at === entry.at) clearOutbox(planId);
    else if (now) writeOutbox(planId, { ...now, base_version: r.data.current_version });
    await sendExtras();
    set({ kind: 'saved', at: r.data.updated_at });
  };

  const autosave: Autosave = createAutosave(save, timers, options.autosave);
  const online = () => {
    if (current.kind === 'offline') autosave.saveNow();
  };
  const canListen = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (canListen) window.addEventListener('online', online);

  return {
    push: (scene, ex) => {
      if (ex) extras = ex;
      writeOutbox(planId, { scene, base_version: link.version, at: new Date().toISOString() });
      if (current.kind === 'conflict' || current.kind === 'limit' || current.kind === 'signed_out')
        return;
      if (current.kind !== 'saving') set({ kind: 'waiting' });
      autosave.changed();
    },
    saveNow: () => {
      nextKind = 'save';
      autosave.saveNow();
    },
    state: () => current,
    keepMine: async () => {
      const head = await call(`/plans/${link.moved_to}`, PlanDetail);
      if (!head.ok) return failure(head);
      saveLink({ ...link, version: head.data.current_version });
      autosave.resume();
      autosave.saveNow();
    },
    takeTheirs: async () => {
      const head = await call(`/plans/${link.moved_to}`, PlanDetail);
      if (!head.ok) {
        failure(head);
        return null;
      }
      saveLink({ ...link, version: head.data.current_version });
      clearOutbox(planId);
      autosave.resume();
      set({ kind: 'saved', at: head.data.updated_at });
      return head.data.scene;
    },
    link: () => link,
    dispose: () => {
      disposed = true;
      autosave.dispose();
      if (retryTimer !== null) timers.clearTimeout(retryTimer);
      if (canListen) window.removeEventListener('online', online);
    },
  };
}

/** The top bar's words for an account state (BF-081 item 5). */
export function accountSaveText(s: AccountSaveState): string {
  switch (s.kind) {
    case 'saved':
    case 'idle':
      return SYNC_COPY.saved;
    case 'saving':
    case 'waiting':
      return SYNC_COPY.saving;
    case 'offline':
      return SYNC_COPY.offline;
    case 'conflict':
      return SYNC_COPY.conflict;
    case 'limit':
      return 'Not saved: this plan has 500 saved versions';
    case 'signed_out':
      return SYNC_COPY.signed_out;
    case 'failed':
      return s.reason;
  }
}
