/**
 * BF-150 (D-BF-1501, REVIEW): the hidden timing readout's figures, in memory only. Nothing is
 * stored or sent: the readout shows them on screen when the address has `?timing=1`, and every
 * mark is a no-op otherwise. They measure the rule-based path only (no model is called).
 */
export type TimingKey = 'designs' | 'change' | 'pan_frame';

export const TIMING_COPY = {
  title: 'Timing (this visit only, nothing is saved or sent)',
  designs: 'From "Make my designs" to the options on screen',
  change: 'Applying a change',
  pan_frame: 'Slowest frame while moving the plan',
  none: 'not measured yet',
  ms: '{n} milliseconds',
} as const;

/** Whether the address asks for the readout: exactly `timing=1`. */
export function timingAsked(search: string): boolean {
  try {
    return new URLSearchParams(search).get('timing') === '1';
  } catch {
    return false;
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

let enabled: boolean | null = null;
const started = new Map<TimingKey, number>();
const figures = new Map<TimingKey, number>();
const listeners = new Set<() => void>();
let version = 0;

function on(): boolean {
  if (enabled === null)
    enabled = typeof window !== 'undefined' && timingAsked(window.location.search);
  return enabled;
}

function changed() {
  version += 1;
  for (const l of listeners) l();
}

/** Starts a measurement (only with `?timing=1`). */
export function timingStart(key: TimingKey) {
  if (!on()) return;
  started.set(key, now());
}

/** Ends a started measurement after the next paint, so the figure includes drawing it. */
export function timingEnd(key: TimingKey) {
  if (!on()) return;
  const t0 = started.get(key);
  if (t0 === undefined) return;
  started.delete(key);
  const done = () => {
    figures.set(key, Math.round(now() - t0));
    changed();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => done());
  else done();
}

/** Keeps the larger of the figure so far and `ms` (the slowest frame). */
export function timingMax(key: TimingKey, ms: number) {
  if (!on()) return;
  const v = Math.round(ms);
  if (v <= (figures.get(key) ?? -1)) return;
  figures.set(key, v);
  changed();
}

export function timingFigure(key: TimingKey): number | null {
  return figures.get(key) ?? null;
}

/** Goes up by one whenever a figure changes (for `useSyncExternalStore`). */
export function timingVersion(): number {
  return version;
}

export function timingSubscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Tests only: forget the figures and read the address again. */
export function timingReset() {
  enabled = null;
  started.clear();
  figures.clear();
  changed();
}
