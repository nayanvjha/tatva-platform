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
  /** AHS-P05.2: the centre of a piece (or of one of its parts) on screen, in page pixels. */
  screenPointOfObject?: (id: string, partId?: string) => { x: number; y: number } | null;
  /** AHS-P05.2: how long the last hover raycast took, in milliseconds. */
  hoverMs?: () => number;
  /** AHS-P05.5: the last 3D measurement in whole mm (null until two points are set). */
  measured?: () => number | null;
  /** AHS-P05.5: clearance zones drawn now and tags the overlay holds. */
  overlay?: () => { zones: number; tags: number };
  /** AHS-P05.3: how many times this view built its scene (one per applied edit). */
  builds?: () => number;
  /** AHS-P05.3: a piece as the plan has it now (mm and degrees), or null. */
  piece?: (id: string) => {
    x_mm: number;
    y_mm: number;
    rotation_deg: number;
    width_mm: number;
    depth_mm: number;
  } | null;
  /** AHS-P05.3: a point on a gizmo handle (local handle units) on screen, in page pixels. */
  gizmoPoint?: (
    handle: 'X' | 'Z' | 'XZ' | 'Y',
    local: [number, number, number],
  ) => { x: number; y: number } | null;
  /** AHS-P05.3: the gizmo now: action, whether a handle is held, which, and the turn so far. */
  gizmoState?: () => { mode: string; dragging: boolean; axis: string | null; yaw: number };
  /** AHS-P05.3: a floor point of the plan (mm) on screen, in page pixels. */
  screenPointOfPlan?: (x_mm: number, y_mm: number) => { x: number; y: number };
}

/** BF-102: the views open now, newest last; `window.__plan3d` speaks for the newest one. */
const open: { hook: Plan3dHook; name: string | undefined }[] = [];

/** `window.__plan3d` plus, for BF-102's two views, `view(name)`: that view's own hook. */
export interface Plan3dWindowHook extends Plan3dHook {
  view: (name: string) => Plan3dHook | null;
}

function publish(w: { __plan3d?: Plan3dWindowHook }) {
  const top = open[open.length - 1];
  if (!top) {
    delete w.__plan3d;
    return;
  }
  w.__plan3d = Object.freeze({
    ...top.hook,
    view: (name: string) => open.find((o) => o.name === name)?.hook ?? null,
  });
}

/**
 * Puts the hook on `window` only when `enabled` (the server's `APP_ENV=test`), frozen so nothing
 * can write through it. Returns the clean-up, which removes it. BF-102: with two views open
 * (compare in 3D), each passes its `name` ("A", "B") and `window.__plan3d.view(name)` returns its
 * own hook; the top-level `camera()` and `screenPointOfRoom()` are the newest view's. This is the
 * same hook, not another one.
 */
export function installPlan3dHook(enabled: boolean, hook: Plan3dHook, name?: string): () => void {
  if (!enabled || typeof window === 'undefined') return () => undefined;
  const w = window as unknown as { __plan3d?: Plan3dWindowHook };
  const entry = { hook: Object.freeze({ ...hook }), name };
  open.push(entry);
  publish(w);
  return () => {
    const i = open.indexOf(entry);
    if (i < 0) return;
    open.splice(i, 1);
    publish(w);
  };
}
