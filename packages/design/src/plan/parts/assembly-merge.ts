import type { PartSpec } from '@tatva/contracts';
import type { GlbNodeMeta } from '../glb-merge';
import { decodeNameMap, engineName } from './name-map';

/**
 * AHS-P03.4: a piece's part assembly (the executor GLB of its current part spec) as `planToGlb`
 * receives it. The API looks it up by the spec's hash (`PlanGlbService`); the exporter merges it in
 * place of the true-size box, or draws the box with `reason` when there are no bytes or the file
 * fails a check below.
 *
 * Frames (AHS research doc 19 section 4): the executor writes part frame L as glTF
 * `(x_l, z_l, y_l) / 1000`. The compiler already applied the reflection, so the file is in Tatva's
 * glTF convention, front towards +Z, the frame `modelPlacement` expects. The merge adds no flip,
 * so winding and normals stay as the executor wrote them.
 */
export interface PlanGlbAssembly {
  /** The spec hash the bytes were built from (written into the piece's extras). */
  spec_hash: string;
  /** Null when no current build can be merged; `reason` says why. */
  bytes: Uint8Array | null;
  reason: string | null;
}

/** The reasons a person may see on a piece drawn as a box instead of its parts. */
export const ASSEMBLY_REASON = {
  /** No finished build of the current spec yet (queued, running or never asked). */
  updating: 'Updating 3D',
  /** The build failed, or its file failed a check here. */
  failed: '3D check failed',
} as const;

/**
 * How far from 1 the placement scale may be on any axis (doc 20 G-04). The spec's envelope is the
 * piece's size, so a correct file needs no stretch; anything else is refused, never stretched.
 */
export const ASSEMBLY_SCALE_TOLERANCE = 1e-6;

/** The only extras a merged part node carries (doc 19 section 7); everything else is dropped. */
export const PART_NODE_EXTRAS = ['tatva_part', 'finish_id'] as const;

/** The part id a copied executor node stands for, by its name (part id or engine name). */
function partIdOfNode(n: Record<string, unknown>, ids: ReadonlySet<string>): string | null {
  if (typeof n.name !== 'string') return null;
  if (ids.has(n.name)) return n.name;
  const id = decodeNameMap(n.name);
  return id && ids.has(id) ? id : null;
}

/**
 * Names and extras for the copied nodes of one piece: a part node is renamed `p_<part id>` (the
 * name map) and carries `tatva_part` and, when the spec gives one, `finish_id` from the plan's own
 * spec, never from the file. Any other node keeps its name and carries no extras.
 */
export function partNodeMeta(spec: Pick<PartSpec, 'parts'>): GlbNodeMeta {
  const ids = new Set(spec.parts.map((p) => p.id));
  const finish = new Map(spec.parts.map((p) => [p.id, p.finish_id]));
  return (n) => {
    const id = partIdOfNode(n, ids);
    if (!id) return null;
    const f = finish.get(id) ?? null;
    return { name: engineName(id), extras: { tatva_part: id, ...(f ? { finish_id: f } : {}) } };
  };
}

/** True when the file holds exactly one node for every part of the spec and nothing unnamed. */
export function assemblyMatchesSpec(
  json: Record<string, unknown>,
  spec: Pick<PartSpec, 'parts'>,
): boolean {
  const ids = new Set(spec.parts.map((p) => p.id));
  const nodes = (json.nodes as Record<string, unknown>[] | undefined) ?? [];
  const seen = new Set<string>();
  for (const n of nodes) {
    if (typeof n.mesh !== 'number') continue;
    const id = partIdOfNode(n, ids);
    if (!id || seen.has(id)) return false;
    seen.add(id);
  }
  return seen.size === ids.size;
}

/** True when every axis of a placement scale is 1 within `ASSEMBLY_SCALE_TOLERANCE`. */
export const unitScale = (s: { x: number; y: number; z: number }): boolean =>
  [s.x, s.y, s.z].every((v) => Math.abs(v - 1) <= ASSEMBLY_SCALE_TOLERANCE);
