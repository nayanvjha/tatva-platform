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
  root: string | readonly string[],
  edges: readonly { a: string; b: string }[],
): string[] {
  const roots = typeof root === 'string' ? [root] : root;
  const adj = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) {
    adj.get(e.a)?.push(e.b);
    adj.get(e.b)?.push(e.a);
  }
  const seen = new Set<string>(roots);
  const queue = [...roots];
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

/** Roles that hang on fittings (slides, hinges) the spec does not model; G-08 and AS-03 skip them. */
export const HUNG_ROLES: ReadonlySet<string> = new Set([
  'front',
  'door',
  'drawer_box',
  'handle',
  'hinge',
  'slide',
  'dowel',
  'hanging_rod',
]);

/** The far gap between two boxes that are not near pairs (Euclidean over the separated axes). */
export function farGap(a: GeometryBBoxMm, b: GeometryBBoxMm): number {
  const s = [0, 1, 2].map((i) => Math.max(a[0][i]! - b[1][i]!, b[0][i]! - a[1][i]!, 0));
  return Math.sqrt(s.reduce((t, v) => t + v * v, 0));
}

export interface AssemblyMeetings {
  /** Unintended overlaps over the tolerance (declared joints left out). */
  overlaps: { a: string; b: string; mm3: number }[];
  /** Declared contacts that do not share a face: the gap, and whether they meet at an edge only. */
  contacts: { a: string; b: string; gap_mm: number; edge_only: boolean; load_path: boolean }[];
  /** Parts that do not reach the root through face contacts or overlaps (hung roles left out). */
  floating: string[];
}

/**
 * AHS-P04.6: the one contact routine behind G-06 to G-08 (layer 2, on the inspected boxes) and AS-01
 * to AS-03 (layer 1, on the spec's own boxes), so both layers judge a meeting the same way. `boxes`
 * are separate parts, never a union (doc 20 NOTES item 7); `roles` and `root` drive the floating
 * test; `tol` is the proposed G-06 and G-07 pair (doc 20 section 8b).
 */
export function assemblyMeetings(
  boxes: readonly (readonly [string, GeometryBBoxMm])[],
  joins: readonly PartJoin[] | undefined,
  roles: ReadonlyMap<string, string>,
  root: string | readonly string[] | undefined,
  tol: { intersection_mm3: number; contact_gap_mm: number },
): AssemblyMeetings {
  const pairs = nearPairs(boxes, tol.contact_gap_mm, tol.contact_gap_mm);
  const meetings = new Map(pairs.map((p) => [partPairKey(p.a, p.b), p]));
  const byId = new Map(boxes);
  const declared = declaredJoins(
    joins,
    boxes.map(([id]) => id),
  );
  const joints = new Set(
    declared.filter((j) => j.kind === 'joint').map((j) => partPairKey(j.a, j.b)),
  );
  const overlaps = pairs
    .filter(
      (p) =>
        p.meeting.intersection_mm3 > tol.intersection_mm3 && !joints.has(partPairKey(p.a, p.b)),
    )
    .map((p) => ({ a: p.a, b: p.b, mm3: p.meeting.intersection_mm3 }));
  const contacts: AssemblyMeetings['contacts'] = [];
  for (const j of declared) {
    if (j.kind !== 'contact') continue;
    const m = meetings.get(partPairKey(j.a, j.b))?.meeting;
    if (m?.face_contact) continue;
    const a = byId.get(j.a);
    const b = byId.get(j.b);
    if (!a || !b) continue;
    const gap = m ? m.gap_mm : farGap(a, b);
    contacts.push({
      a: j.a,
      b: j.b,
      gap_mm: Math.max(0, gap),
      edge_only: m !== undefined && m.gap_mm <= tol.contact_gap_mm,
      load_path: j.load_path,
    });
  }
  let floating: string[] = [];
  // AHS-P05.6: an array copy is walked from its own root too.
  const roots = (typeof root === 'string' ? [root] : (root ?? [])).filter((r) => byId.has(r));
  if (roots.length) {
    const edges = pairs.filter((p) => p.meeting.face_contact || p.meeting.intersection_mm3 > 0);
    // Doors, drawer fronts, drawer boxes and hardware hang on fittings the spec does not model, so
    // they are left out rather than reported (the `FLOATING_SHELL` noise doc 20 warns about).
    const fixed = boxes.map(([i]) => i).filter((i) => !HUNG_ROLES.has(roles.get(i) ?? 'other'));
    floating = floatingParts(fixed, roots, edges);
  }
  return { overlaps, contacts, floating };
}
