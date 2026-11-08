import type { PlanFinding, PlanScene } from '@tatva/contracts';
import type { Point } from '../../geometry';
import type { PlanAnalysis } from '../analyse';

/**
 * Invariant checks for the robustness suite (DS-016). Each returns null when the invariant holds,
 * or a plain sentence saying what broke. They are written from the definitions, not from the
 * engine's own helpers, so a bug in a helper cannot hide itself.
 */

const cross = (o: Point, a: Point, b: Point) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

export function ringArea(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

function ringLength(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

/** A vertex key's position ("x,y" to the millimetre, maybe with a "#n" suffix). */
function keyPoint(key: string): Point {
  const [x, y] = key.split('#')[0]!.split(',').map(Number);
  return { x: x!, y: y! };
}

/** Connected groups of the live wall graph, as a group number per vertex key. */
export function wallGroups(an: PlanAnalysis): Map<string, number> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let y = x;
    while (parent.get(y) !== r) {
      const n = parent.get(y)!;
      parent.set(y, r);
      y = n;
    }
    return r;
  };
  for (const e of an.edges) {
    if (!parent.has(e.u)) parent.set(e.u, e.u);
    if (!parent.has(e.v)) parent.set(e.v, e.v);
    const a = find(e.u);
    const b = find(e.v);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  const ids = new Map<string, number>();
  const out = new Map<string, number>();
  for (const k of [...parent.keys()].sort()) {
    const r = find(k);
    if (!ids.has(r)) ids.set(r, ids.size);
    out.set(k, ids.get(r)!);
  }
  return out;
}

/** 3.4: every bounded face has positive area, its area is its ring less its holes, and the
 * faces of each connected group add up to that group's outer area. */
export function checkFaceAreas(an: PlanAnalysis): string | null {
  const groups = wallGroups(an);
  for (const f of an.faces) {
    if (!(f.area_mm2 > 0)) return `Face ${f.index} has area ${f.area_mm2}, not above zero.`;
    const ring = ringArea(f.polygon);
    const holes = f.holes.reduce((s, h) => s + ringArea(h), 0);
    if (Math.abs(ring - holes - f.area_mm2) > 1)
      return `Face ${f.index} area ${f.area_mm2} is not its ring ${ring} less its holes ${holes}.`;
  }
  const faceGroup = an.faces.map((f) => {
    const e = an.edges[f.edges[0]!];
    return e ? groups.get(e.u)! : -1;
  });
  const groupCount = new Set(groups.values()).size;
  for (let g = 0; g < groupCount; g++) {
    // The outer walk: every half-edge whose face is not one of this group's faces. Each end is
    // read from its vertex key (the merged vertex to the millimetre), so the walk closes exactly;
    // a piece's own end points may sit up to the snap tolerance off the merged vertex.
    let twice = 0;
    let perimeter = 0;
    for (const e of an.edges) {
      if (groups.get(e.u) !== g) continue;
      const p = keyPoint(e.u);
      const q = keyPoint(e.v);
      const left = e.faces[0];
      const right = e.faces[1];
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (left < 0 || faceGroup[left] !== g) {
        twice += p.x * q.y - q.x * p.y;
        perimeter += len;
      }
      if (right < 0 || faceGroup[right] !== g) {
        twice += q.x * p.y - p.x * q.y;
        perimeter += len;
      }
    }
    const outer = Math.abs(twice) / 2;
    const own = an.faces.filter((_, i) => faceGroup[i] === g);
    const sum = own.reduce((s, f) => s + ringArea(f.polygon), 0);
    // Rounding each vertex to the millimetre moves an outline's area by at most its length times
    // 0.71 mm; the faces' outlines run along the same vertices.
    const ownPerimeter = own.reduce((s, f) => s + ringLength(f.polygon), 0);
    const slack = 1 + own.length + perimeter + ownPerimeter;
    if (Math.abs(sum - outer) > slack)
      return `Wall group ${g}: its ${own.length} faces add up to ${sum} mm², but its outline encloses ${outer} mm².`;
  }
  return null;
}

/** 3.5: vertices minus edges plus bounded faces equals the number of connected groups. */
export function checkEuler(an: PlanAnalysis): string | null {
  const groups = wallGroups(an);
  const V = groups.size;
  const E = an.edges.length;
  const F = an.faces.length;
  const C = new Set(groups.values()).size;
  return V - E + F === C
    ? null
    : `Euler check failed: ${V} vertices - ${E} edges + ${F} faces = ${V - E + F}, not ${C} groups.`;
}

/** 3.6: every live edge has two face entries, each a face index or -1. */
export function checkEdgeFaces(an: PlanAnalysis): string | null {
  for (const [i, e] of an.edges.entries()) {
    if ((e.faces as readonly number[]).length !== 2)
      return `Edge ${i} has ${String((e.faces as readonly number[]).length)} face entries.`;
    for (const f of e.faces)
      if (!(f === -1 || (Number.isInteger(f) && f >= 0 && f < an.faces.length)))
        return `Edge ${i} names face ${f}, which does not exist.`;
  }
  return null;
}

/** Whether two segments cross at a point inside both (not at an end). */
function properCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const eps = 1e-6;
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  return (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  );
}

/** 3.7: no two sides of a room's outline cross. Sides meeting at a shared corner (a pinch
 * where a single wall joins an island to the outline) are allowed. */
export function checkRoomsSimple(an: PlanAnalysis): string | null {
  for (const g of an.rooms) {
    const poly = g.polygon;
    if (!poly) continue;
    const n = poly.length;
    if (n < 3) return `Room ${g.room.id} outline has ${n} corners.`;
    for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        if (properCross(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!))
          return `Room ${g.room.id} outline crosses itself (sides ${i} and ${j}).`;
      }
    }
  }
  return null;
}

/** Every analysis invariant (3.4 to 3.7), first failure first. */
export function analysisInvariants(an: PlanAnalysis): string | null {
  return checkEdgeFaces(an) ?? checkFaceAreas(an) ?? checkEuler(an) ?? checkRoomsSimple(an);
}

/** A finding as a comparable string (rule, severity and sorted elements). */
export function findingKey(f: PlanFinding): string {
  return `${f.rule_id}|${f.severity}|${[...f.element_ids].sort().join(',')}`;
}

export function findingSet(fs: readonly PlanFinding[]): string[] {
  return fs.map(findingKey).sort();
}

/** Room areas by id, rounded to the nearest mm² (null: not closed). */
export function roomAreas(an: PlanAnalysis): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const g of [...an.rooms].sort((a, b) => (a.room.id < b.room.id ? -1 : 1)))
    out[g.room.id] = g.face === null ? null : Math.round(g.area_mm2);
  return out;
}

/** A deterministic shuffle (a seeded Fisher-Yates), so order tests repeat. */
export function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  let s = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Moves every position of a plan's level geometry by an integer vector. */
export function translatePlan(plan: PlanScene, dx: number, dy: number): PlanScene {
  return {
    ...plan,
    nodes: plan.nodes.map((n) => ({ ...n, x_mm: n.x_mm + dx, y_mm: n.y_mm + dy })),
    rooms: plan.rooms.map((r) => ({
      ...r,
      anchor: { x_mm: r.anchor.x_mm + dx, y_mm: r.anchor.y_mm + dy },
    })),
  };
}

/** Turns a plan's level geometry a quarter turn about the origin: (x, y) to (-y, x). */
export function rotatePlan90(plan: PlanScene): PlanScene {
  return {
    ...plan,
    nodes: plan.nodes.map((n) => ({ ...n, x_mm: -n.y_mm || 0, y_mm: n.x_mm })),
    rooms: plan.rooms.map((r) => ({
      ...r,
      anchor: { x_mm: -r.anchor.y_mm || 0, y_mm: r.anchor.x_mm },
    })),
  };
}
