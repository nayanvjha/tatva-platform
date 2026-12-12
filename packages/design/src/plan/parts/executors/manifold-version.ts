import type { GeometryCapabilities } from '@tatva/contracts';

/**
 * AHS-P02.4: the identity of the Manifold executor (D-AHS-02: manifold-3d 4.0.0, Apache-2.0). The
 * executor runs only in the worker (`apps/worker/src/geometry`), but the API needs the same
 * version to look up a cached preview and to name its storage key, so it lives here.
 *
 * The worker checks at start that the installed `manifold.wasm` has this SHA-256 and refuses to
 * run otherwise; bump `MANIFOLD_RUNNER_VERSION` whenever the runner's output for the same program
 * can change. Either change gives a new version, so no stale preview is ever served.
 */
export const MANIFOLD_PACKAGE_VERSION = '4.0.0';
export const MANIFOLD_WASM_SHA256 =
  '9d749c9e04e6c2af502f2748b4f2fc667e10ecb10ed04ecd63148d8a8f001695';
export const MANIFOLD_RUNNER_VERSION = 1;
export const MANIFOLD_EXECUTOR_VERSION = `manifold-3d@${MANIFOLD_PACKAGE_VERSION}+wasm.${MANIFOLD_WASM_SHA256.slice(0, 12)}+runner.${MANIFOLD_RUNNER_VERSION}`;

/**
 * What the Manifold executor can produce (one copy, read by the worker's executor and by the API).
 * `step`: AHS-P03.5 writes a "Draft solid, not engineering-approved" STEP from the executor's own
 * checked mesh (`stepDraftFromGlb`, one triangulated faceted solid per part); it is not a B-rep
 * from a CAD kernel. It is OFF: the recorded founder decision D-AHS-02 says "STEP is not offered",
 * so the writer is built and tested but nothing can reach it (the API refuses `step_draft` with
 * `INVALID_STATE` reason `step_not_offered`). Turning it on is this one value plus a decision record.
 */
export const MANIFOLD_CAPABILITIES = {
  step: false,
  png: false,
  booleans: true,
  bevel: false,
  /**
   * AHS-P09.4, checked against the installed manifold-3d 4.0.0 typings and by real runs in
   * `manifold.test.ts`. Manifold has no sweep or loft call of its own:
   * - `revolve`: Manifold's own `revolve` of the half-section.
   * - `sweep`: the runner extrudes the profile along each straight leg (Manifold `extrude`),
   *   cuts the legs at the mitre planes (`trimByPlane`) and joins them (`union`). Only paths of
   *   legs along x, y or z are offered (`sweepLegs`), so every box is exact in whole mm.
   * - `loft`: the convex hull (`hull`) of each pair of neighbouring sections. That is a true loft
   *   only for convex sections, so `loft` takes `section` profiles, which are all convex.
   */
  sweep: true,
  loft: true,
  revolve: true,
} as const satisfies GeometryCapabilities;
