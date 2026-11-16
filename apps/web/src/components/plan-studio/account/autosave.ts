/**
 * DS-010 (BF-081; D-DS row, REVIEW): when the account copy of a design is written. Pure and timer
 * injectable, so it is tested with fake timers.
 *
 * - A change waits `DEBOUNCE_MS` after the last edit (3 s, proposal).
 * - At most one save is in flight; changes made meanwhile go in the next round.
 * - Two autosaves of the same design are at least `MIN_GAP_MS` apart (20 s, proposal), so an hour
 *   of continuous editing writes at most 180 versions (arithmetic estimate: 3,600 s / 20 s).
 * - "Save now" skips the debounce and the gap, but never the one-in-flight rule.
 */
export const DEBOUNCE_MS = 3_000;
export const MIN_GAP_MS = 20_000;

export interface Timers {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
}

export const REAL_TIMERS: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};

export interface Autosave {
  /** Something changed: schedule a save. */
  changed: () => void;
  /** Save as soon as nothing is in flight (bypasses the debounce and the gap). */
  saveNow: () => void;
  /** True while the debounce or the gap is waiting. */
  waiting: () => boolean;
  inFlight: () => boolean;
  /** Stop scheduling (conflict, version limit or sign-out); `resume` starts again. */
  pause: () => void;
  resume: () => void;
  dispose: () => void;
}

/** `save` resolves when the write has finished (whatever its result). */
export function createAutosave(
  save: () => Promise<void>,
  timers: Timers = REAL_TIMERS,
  opts: { debounceMs?: number; minGapMs?: number } = {},
): Autosave {
  const debounce = opts.debounceMs ?? DEBOUNCE_MS;
  const gap = opts.minGapMs ?? MIN_GAP_MS;
  let timer: unknown = null;
  let flying = false;
  let dirty = false;
  let urgent = false;
  let paused = false;
  let lastStart = -Infinity;

  const clear = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };

  const run = () => {
    clear();
    if (paused || flying || !dirty) return;
    flying = true;
    dirty = false;
    urgent = false;
    lastStart = timers.now();
    void save()
      .catch(() => undefined)
      .finally(() => {
        flying = false;
        if (dirty && !paused) schedule(urgent);
      });
  };

  const schedule = (now: boolean) => {
    clear();
    if (paused || flying) return;
    const wait = now ? 0 : Math.max(debounce, lastStart + gap - timers.now());
    timer = timers.setTimeout(run, wait);
  };

  return {
    changed: () => {
      dirty = true;
      if (!flying) schedule(urgent);
    },
    saveNow: () => {
      dirty = true;
      urgent = true;
      if (!flying) schedule(true);
    },
    waiting: () => timer !== null,
    inFlight: () => flying,
    pause: () => {
      paused = true;
      clear();
    },
    resume: () => {
      paused = false;
      if (dirty && !flying) schedule(urgent);
    },
    dispose: () => {
      paused = true;
      clear();
    },
  };
}
