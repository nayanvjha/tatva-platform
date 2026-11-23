import type { PlanScene } from '@tatva/contracts';
import { type CaptureState, STUDIO_CONFIRMED } from '@tatva/design';

/**
 * SI-003 (client): helpers for the confirm-geometry gate on an uploaded plan. A plan built in Plan
 * Studio is user-authored and already confirmed; a plan from the wall finder (an uploaded photo or
 * PDF) has `extracted` wall lengths and must be confirmed step by step before it is scored (D-SI-05).
 */

/** True when the plan came from the wall finder (any wall length is `extracted`), so it needs the
 * confirm steps before scoring. A Studio-drawn plan returns false. */
export function planNeedsCapture(scene: PlanScene): boolean {
  return scene.walls.some((w) => w.length.source === 'extracted');
}

/** The starting confirmation flags: all confirmed for a Studio plan, all unconfirmed for an upload. */
export function initialCaptureState(scene: PlanScene): CaptureState {
  return planNeedsCapture(scene)
    ? {
        scaleSet: false,
        boundariesConfirmed: false,
        roomTypesConfirmed: false,
        entranceConfirmed: false,
      }
    : { ...STUDIO_CONFIRMED };
}
