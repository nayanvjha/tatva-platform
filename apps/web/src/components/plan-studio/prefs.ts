/**
 * Small editor preferences kept on this device only (DS-028), never in the plan. Every read and
 * write is guarded: private windows and blocked storage simply fall back to the default.
 */
export const PAN_HINT_KEY = 'tatva.plans.hint.pan-space.v1';
export const SNAP_BACK_KEY = 'tatva.plans.snap-back.v1';

export function readFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function writeFlag(key: string, on: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (on) window.localStorage.setItem(key, '1');
    else window.localStorage.removeItem(key);
  } catch {
    /* storage blocked: the preference lasts for this visit only */
  }
}
