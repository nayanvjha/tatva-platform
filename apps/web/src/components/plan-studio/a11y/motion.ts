/**
 * "Reduce motion" (DS-030, WCAG 2.2 SC 2.3.3 good practice; the CSS rules are in
 * `studio.module.css`). If the setting cannot be read, motion stays as it is today.
 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

/** Walkthrough steps when motion is reduced: each key press jumps instead of gliding. */
export const WALK_STEP_M = 0.5;
export const WALK_TURN_RAD = Math.PI / 12;
