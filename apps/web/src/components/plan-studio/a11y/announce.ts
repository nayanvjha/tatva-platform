/**
 * Screen reader announcements for the plan editor (DS-030, D-DS-092). One polite live region for
 * changes ("Kitchen is now 3.0 by 2.7 metres", "Undone: wall moved 300 millimetres") and one
 * assertive region used only for errors. Polite messages are debounced: a burst (a held arrow
 * key, a drag) is said once, as its last message. Nothing is said on pointer moves.
 */
export interface Announcement {
  text: string;
  assertive: boolean;
  /** Increases on every announcement, so the same words can be said twice. */
  n: number;
}

export interface Announcer {
  say(text: string, opts?: { assertive?: boolean }): void;
  subscribe(fn: (a: Announcement) => void): () => void;
  /** Says a waiting polite message now (tests, unmount). */
  flush(): void;
  dispose(): void;
}

/** Polite messages wait this long for a quieter moment; a newer one replaces a waiting one. */
export const ANNOUNCE_DEBOUNCE_MS = 250;

export function createAnnouncer(delayMs = ANNOUNCE_DEBOUNCE_MS): Announcer {
  const listeners = new Set<(a: Announcement) => void>();
  let n = 0;
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const emit = (text: string, assertive: boolean) => {
    n += 1;
    for (const fn of listeners) fn({ text, assertive, n });
  };
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const text = pending;
    pending = null;
    if (text) emit(text, false);
  };
  return {
    say(text, opts) {
      const t = text.trim();
      if (!t) return;
      if (opts?.assertive) {
        emit(t, true);
        return;
      }
      pending = t;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    flush,
    dispose() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
      listeners.clear();
    },
  };
}
