import type { GeometryBBoxMm } from '@tatva/contracts';
import type { PartJoin } from './families/types';

/**
 * AHS-P02.8 (doc 20 G-06 to G-08): how two part boxes meet, worked out from axis-aligned boxes in
 * the piece's local frame (frame L, mm). Pure and bounded: 120 parts give at most 7,140 pairs, and
 * a pair farther apart than `near` on any axis is dropped before any other sum.
 *
 * This is box-level: a part with a cut (a drawer tray) is its outer box here, so an overlap inside
 * a cut-out is still counted. Every family generator today places parts so that boxes do not
 * overlap; a true mesh intersection is the executor's job (doc 20 G-06, `clearance()`), not this.
 */

/** Per axis: positive is the distance between the boxes, negative the overlap length. */
export function axisSeparation(a: GeometryBBoxMm, b: GeometryBBoxMm): [number, number, number] {
  return [0, 1, 2].map((i) => Math.max(a[0][i]! - b[1][i]!, b[0][i]! - a[1][i]!)) as [
    number,
    number,
    number,
  ];
}

export interface BoxMeeting {
  /** Closest approach: 0 touching, positive apart (Euclidean over the separated axes), negative overlap depth. */
  gap_mm: number;
  /** Shared volume (mm³), 0 unless every axis overlaps. */
  intersection_mm3: number;
  /**
   * True when the boxes share a face patch: at most `tol` apart on exactly one axis and overlapping
   * with positive length on the other two. Edge-only or corner-only touching is false, which is
   * how an edge-only join is caught (a watertight flag cannot see it, doc 20 NOTES item 7).
   */
  face_contact: boolean;
}

export function boxMeeting(a: GeometryBBoxMm, b: GeometryBBoxMm, tol: number): BoxMeeting {
  const s = axisSeparation(a, b);
  const apart = s.filter((v) => v > 0);
  const gap = apart.length ? Math.sqrt(apart.reduce((t, v) => t + v * v, 0)) : Math.max(...s);
  const overlapping = s.every((v) => v < 0);
  const intersection = overlapping ? s.reduce((t, v) => t * -v, 1) : 0;
  // Face contact: one axis within [-tol, tol] (touching or nearly), the other two overlapping.
  const touching = s.filter((v) => v >= -tol && v <= tol).length;
  const overlapped = s.filter((v) => v < -tol).length;
  const face = touching >= 1 && touching + overlapped === 3 && overlapped >= 2;
  return { gap_mm: gap, intersection_mm3: intersection, face_contact: face };
}

export interface PartPair {
  a: string;
  b: string;
  meeting: BoxMeeting;
}

/**
 * Every pair of parts no farther apart than `near` on any axis (the bbox pre-filter), with how
 * they meet. Pairs are in input order (`a` before `b`).
 */
export function nearPairs(
  boxes: readonly (readonly [string, GeometryBBoxMm])[],
  near: number,
  tol: number,
): PartPair[] {
  const out: PartPair[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const [ia, a] = boxes[i]!;
    for (let j = i + 1; j < boxes.length; j++) {
      const [ib, b] = boxes[j]!;
      // Pre-filter: separated by more than `near` on one axis means nothing to check.
      if (
        a[0][0] - b[1][0] > near ||
        b[0][0] - a[1][0] > near ||
        a[0][1] - b[1][1] > near ||
        b[0][1] - a[1][1] > near ||
        a[0][2] - b[1][2] > near ||
        b[0][2] - a[1][2] > near
      )
        continue;
      out.push({ a: ia, b: ib, meeting: boxMeeting(a, b, tol) });
    }
  }
  return out;
}

export interface DeclaredJoin {
  a: string;
  b: string;
  kind: PartJoin['kind'];
  load_path: boolean;
}

/** The declared pairs among `ids` (a pair matched both ways counts once). */
export function declaredJoins(
  joins: readonly PartJoin[] | undefined,
  ids: readonly string[],
): DeclaredJoin[] {
  const out = new Map<string, DeclaredJoin>();
  for (const j of joins ?? []) {
    const ra = new RegExp(j.a);
    const rb = new RegExp(j.b);
    for (const a of ids)
      for (const b of ids) {
        if (a === b || !ra.test(a) || !rb.test(b)) continue;
        const key = partPairKey(a, b);
        const prev = out.get(key);
        // A joint and a contact on the same pair: the joint wins for G-06, the contact for G-07.
        if (!prev) out.set(key, { a, b, kind: j.kind, load_path: j.load_path === true });
        else if (j.load_path) prev.load_path = true;
      }
  }
  return [...out.values()];
}

/** An order-free key for a pair of part ids. */
export function partPairKey(a: string, b: string): string {
  return a < b ? `${a} ${b}` : `${b} ${a}`;
}

/**
 * The parts that cannot reach `root` through face contacts (G-08). `edges` are the pairs in face
 * contact. Parts are returned in input order.
 */
export function floatingParts(
  ids: readonly string[],
  root: string,
  edges: readonly { a: string; b: string }[],
): string[] {
  const adj = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) {
    adj.get(e.a)?.push(e.b);
    adj.get(e.b)?.push(e.a);
  }
  const seen = new Set<string>([root]);
  const queue = [root];
  while (queue.length) {
    const at = queue.shift()!;
    for (const n of adj.get(at) ?? [])
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
  }
  return ids.filter((id) => !seen.has(id));
}
