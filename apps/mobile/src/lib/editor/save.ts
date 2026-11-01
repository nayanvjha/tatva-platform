/**
 * The B-04 save machine (A4-PLAN section 7, D-A4-16, D-A4-17), pure so jest can drive every path.
 * A change arms `pending`; about one second later the screen starts a save. A network failure
 * means "Saved on this phone" and a retry on reconnect; a server failure retries with backoff and
 * after three failures raises the Banner; a 409 opens the conflict Dialog. Changes made while a
 * save is in flight are saved again when it returns.
 */

export type SaveStatus =
  'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'retrying' | 'conflict' | 'signed_out';

export interface SaveState {
  status: SaveStatus;
  /** The server version the phone's document is based on. */
  baseVersion: number;
  /** Editor revision last accepted by the server. */
  savedRevision: number;
  /** Editor revision being saved right now, if any. */
  inFlight: number | null;
  /** Consecutive server failures (the Banner shows from three). */
  failures: number;
}

export type SaveEvent =
  | { type: 'changed'; revision: number }
  | { type: 'start'; revision: number }
  | { type: 'saved'; version: number }
  | { type: 'network_error' }
  | { type: 'server_error' }
  | { type: 'conflict' }
  | { type: 'signed_out' }
  | { type: 'resolved'; version: number; revision: number }
  | { type: 'online' };

/** About one second after the last change (D-A4-16, PROPOSED in prompt 62). */
export const SAVE_DEBOUNCE_MS = 1000;
/** Backoff before each retry after a server failure: 2 s, 5 s, then every 15 s. */
export const RETRY_DELAYS_MS = [2000, 5000, 15000];
/** From this many failures the Banner "Your latest changes aren't saved yet." shows. */
export const BANNER_AFTER = 3;

export function initialSave(baseVersion: number, revision = 0): SaveState {
  return { status: 'idle', baseVersion, savedRevision: revision, inFlight: null, failures: 0 };
}

export function saveReducer(state: SaveState, event: SaveEvent): SaveState {
  switch (event.type) {
    case 'changed':
      if (event.revision === state.savedRevision && state.inFlight === null) return state;
      if (state.status === 'conflict' || state.status === 'signed_out') return state;
      if (state.inFlight !== null) return state; // saved again when the flight returns
      if (state.status === 'offline') return state; // kept on the phone until reconnect
      return { ...state, status: state.status === 'retrying' ? 'retrying' : 'pending' };
    case 'start':
      return {
        ...state,
        status: state.status === 'retrying' ? 'retrying' : 'saving',
        inFlight: event.revision,
      };
    case 'saved':
      return {
        status: 'saved',
        baseVersion: event.version,
        savedRevision: state.inFlight ?? state.savedRevision,
        inFlight: null,
        failures: 0,
      };
    case 'network_error':
      return { ...state, status: 'offline', inFlight: null };
    case 'server_error':
      return { ...state, status: 'retrying', inFlight: null, failures: state.failures + 1 };
    case 'conflict':
      return { ...state, status: 'conflict', inFlight: null };
    case 'signed_out':
      return { ...state, status: 'signed_out', inFlight: null };
    case 'resolved':
      return {
        status: 'saved',
        baseVersion: event.version,
        savedRevision: event.revision,
        inFlight: null,
        failures: 0,
      };
    case 'online':
      return state.status === 'offline' ? { ...state, status: 'pending' } : state;
  }
}

/** True when the editor holds changes the server has not accepted. */
export function isDirty(state: SaveState, revision: number): boolean {
  return revision !== state.savedRevision;
}

/** Whether the screen should start a save now (after the debounce or a retry delay). */
export function shouldSave(state: SaveState, revision: number): boolean {
  return (
    state.inFlight === null &&
    isDirty(state, revision) &&
    (state.status === 'pending' ||
      state.status === 'retrying' ||
      state.status === 'saved' ||
      state.status === 'idle')
  );
}

export function retryDelay(failures: number): number {
  return RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1] ?? RETRY_DELAYS_MS[0]!;
}

export type StatusLine =
  'Saving' | 'Saved' | 'Saved on this phone' | "Couldn't save. Retrying" | null;

/** The top bar's second line (prompt 62.1; frames Saving, Saved, Offline, Couldn't save). */
export function statusLine(state: SaveState, revision: number): StatusLine {
  switch (state.status) {
    case 'idle':
      return state.savedRevision === revision && state.baseVersion > 0 ? 'Saved' : null;
    case 'pending':
    case 'saving':
      return 'Saving';
    case 'saved':
      return isDirty(state, revision) ? 'Saving' : 'Saved';
    case 'offline':
    case 'signed_out':
    case 'conflict':
      return 'Saved on this phone';
    case 'retrying':
      return "Couldn't save. Retrying";
  }
}

export function showFailureBanner(state: SaveState): boolean {
  return state.status === 'retrying' && state.failures >= BANNER_AFTER;
}
