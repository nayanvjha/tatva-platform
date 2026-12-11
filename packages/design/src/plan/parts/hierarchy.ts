import {
  type PartCheckFinding,
  type PartSpec,
  type PartSpecPart,
  partBoxMm,
  partSpecUnionMm,
} from '@tatva/contracts';
import { finding } from './errors';
import type { FamilyGenerator } from './families/types';

/**
 * AHS-P03.1: the part hierarchy inside one spec. The contract (PS-13) guarantees every parent is
 * an earlier part and the depth is capped, so these helpers iterate (no recursion) and a spec
 * that reached them cannot loop. `parent` absent reads as null (a root).
 */
type Parts = readonly PartSpecPart[];

export const parentOf = (p: PartSpecPart): string | null => p.parent ?? null;

/** The direct children of `id` (of the roots when `id` is null), in spec order. */
export function childrenOf(parts: Parts, id: string | null): PartSpecPart[] {
  return parts.filter((p) => parentOf(p) === id);
}

/**
 * `id` and every descendant, in spec order. Because parents come first, one forward pass that
 * adds a part when its parent is already in the set finds the whole subtree. Empty for an
 * unknown id.
 */
export function subtree(parts: Parts, id: string): PartSpecPart[] {
  const inTree = new Set<string>();
  const out: PartSpecPart[] = [];
  for (const p of parts) {
    const parent = parentOf(p);
    if (p.id === id || (parent !== null && inTree.has(parent))) {
      inTree.add(p.id);
      out.push(p);
    }
  }
  return out;
}

/**
 * The ids from the root down to `id` (inclusive); empty for an unknown id. Bounded by the part
 * count, so even a malformed input that never passed PS-13 cannot loop.
 */
export function pathOf(parts: Parts, id: string): string[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const path: string[] = [];
  let at = byId.get(id);
  while (at && path.length <= parts.length) {
    path.unshift(at.id);
    const parent = parentOf(at);
    at = parent === null ? undefined : byId.get(parent);
  }
  return path;
}

/**
 * PS-14: for each part whose role the family declares contained, its box must lie inside the
 * union box of its parent's subtree without the part's own subtree (the parent and its other
 * descendants). A root, or a parent subtree with nothing else in it, is not checked.
 */
export function containmentFindings(spec: PartSpec, gen: FamilyGenerator): PartCheckFinding[] {
  const out: PartCheckFinding[] = [];
  if (!gen.contains) return out;
  for (const p of spec.parts) {
    const severity = gen.contains[p.role];
    const parent = parentOf(p);
    if (!severity || parent === null) continue;
    const own = new Set(subtree(spec.parts, p.id).map((x) => x.id));
    const host = partSpecUnionMm(subtree(spec.parts, parent).filter((x) => !own.has(x.id)));
    const b = partBoxMm(p);
    if (!host || !b) continue;
    const inside = [0, 1, 2].every((k) => b.min[k]! >= host.min[k]! && b.max[k]! <= host.max[k]!);
    if (!inside)
      out.push(finding('PS-14', `part ${p.id} sticks out of its parent ${parent}`, severity, p.id));
  }
  return out;
}
