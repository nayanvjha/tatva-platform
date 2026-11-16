'use client';

import { createContext, useContext } from 'react';

/**
 * BF-100 (D-BF-1004, REVIEW): true only when `APP_ENV=test` (the Playwright test server sets it).
 * Read on the server by the page and passed down as a prop to `PlanStudio`, which provides it
 * here, as the studio passes its other switches. While true, `View3D` exposes the read-only
 * `window.__plan3d` hook (`camera()` and `screenPointOfRoom(roomId)`); otherwise it is absent.
 * BF-101 and BF-102 reuse this hook and add no other.
 */
export const Plan3dTestHook = createContext(false);

export function usePlan3dTestHook(): boolean {
  return useContext(Plan3dTestHook);
}

/** The shape of `window.__plan3d`. Distances and the eye are in plan units (millimetres). */
export interface Plan3dHook {
  camera: () => {
    yaw: number;
    pitch: number;
    dist: number;
    eye: { x: number; y: number; z: number };
  };
  screenPointOfRoom: (roomId: string) => { x: number; y: number } | null;
}

/**
 * Puts the hook on `window` only when `enabled` (the server's `APP_ENV=test`), frozen so nothing
 * can write through it. Returns the clean-up, which removes it when it is still this one.
 */
export function installPlan3dHook(enabled: boolean, hook: Plan3dHook): () => void {
  if (!enabled || typeof window === 'undefined') return () => undefined;
  const frozen: Plan3dHook = Object.freeze({ ...hook });
  const w = window as unknown as { __plan3d?: Plan3dHook };
  w.__plan3d = frozen;
  return () => {
    if (w.__plan3d === frozen) delete w.__plan3d;
  };
}
