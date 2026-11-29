import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { type Point, pointInPolygon } from '../geometry';
import { analysePlan } from './analyse';
import { applyPlanCommands } from './commands';
import { wallFaces } from './faces';
import { angledHundredPlan, planFrom, polar, type Seg } from './fixtures/angled-plans';
import { twoFloorsWithStair } from './fixtures/two-floor';
import { ifcWallFrame, planIfc, wallConnections } from './ifc';
import { EXTERIOR_WALL_MM } from './model';
import { stairSolids } from './stairs';
import { validatePlan } from './validate';

/**
 * W1.06: the IFC walls are the joined outlines the drawings use. The STEP text is read back here
 * (placements, extruded profiles and polylines) into plan millimetres, and footprints are checked
 * on a 5 mm grid: no point inside two walls, no gap at a resolved corner.
 */

const O = { generated_at: '2026-11-29T10:00:00.000Z' };

/** `#12=IFCWALL(...)` lines as id to body. */
function entities(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^(#\d+)=(.*);$/.exec(line);
    if (m) out.set(m[1]!, m[2]!);
  }
  return out;
}

/** Top-level arguments of `NAME(a,b,(c,d),...)`. */
function args(body: string): string[] {
  const inner = body.slice(body.indexOf('(') + 1, body.lastIndexOf(')'));
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = '';
  for (const ch of inner) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === '(') depth++;
    if (!quoted && ch === ')') depth--;
    if (!quoted && depth === 0 && ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const refs = (list: string) => list.replace(/[()]/g, '').split(',').filter(Boolean);
const nums = (body: string) =>
  args(body)[0]!
    .replace(/[()]/g, '')
    .split(',')
    .map((v) => Number(v));

interface WallFootprint {
  name: string;
  guid: string;
  polygons: Point[][];
}

/** Each IfcWall's profile outlines in plan coordinates (x, and y mirrored back). */
function wallFootprints(text: string): WallFootprint[] {
  const e = entities(text);
  const out: WallFootprint[] = [];
  for (const body of e.values()) {
    if (!body.startsWith('IFCWALL(')) continue;
    const a = args(body);
    const placement = args(e.get(a[5]!)!);
    const axis = args(e.get(placement[1]!)!);
    const [lx, ly] = nums(e.get(axis[0]!)!);
    const [dx, dy] = nums(e.get(axis[2]!)!);
    const toPlan = (u: number, v: number): Point => {
      // IFC world: location + u * X + v * Y, with Y = Z x X = (-X.y, X.x); plan y is mirrored.
      const x = lx! + u * dx! - v * dy!;
      const y = ly! + u * dy! + v * dx!;
      return { x, y: -y };
    };
    const shape = args(e.get(a[6]!)!);
    const rep = args(e.get(refs(shape[2]!)[0]!)!);
    const polygons = refs(rep[3]!).map((solid) => {
      const profId = args(e.get(solid)!)[0]!;
      const profBody = e.get(profId)!;
      const prof = args(profBody);
      if (profBody.startsWith('IFCRECTANGLEPROFILEDEF(')) {
        // The pre-W1.06 centre-line box: a rectangle centred on its 2D placement.
        const [cx, cy] = nums(e.get(args(e.get(prof[2]!)!)[0]!)!);
        const [w, d] = [Number(prof[3]), Number(prof[4])];
        return [
          toPlan(cx! - w / 2, cy! - d / 2),
          toPlan(cx! + w / 2, cy! - d / 2),
          toPlan(cx! + w / 2, cy! + d / 2),
          toPlan(cx! - w / 2, cy! + d / 2),
        ];
      }
      expect(profBody.startsWith('IFCARBITRARYCLOSEDPROFILEDEF(')).toBe(true);
      const poly = args(e.get(prof[2]!)!);
      const pts = refs(poly[0]!).map((id) => nums(e.get(id)!));
      return pts.slice(0, -1).map(([u, v]) => toPlan(u!, v!));
    });
    for (const poly of polygons) expect(poly.length).toBeGreaterThanOrEqual(3);
    out.push({ name: a[2]!.replace(/'/g, ''), guid: a[0]!, polygons });
  }
  return out;
}

/** Grid points (5 mm) in a box where two footprints overlap, ignoring points within 1 mm of an
 * edge; and points no footprint covers. */
/** Distance from a point to a polygon's outline (0 only on an edge, unlike `distanceToPolygon`). */
function segmentDistance(p: Point, a: Point, b: Point): number {
  const [vx, vy] = [b.x - a.x, b.y - a.y];
  const L2 = vx * vx + vy * vy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / L2)) : 0;
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

function edgeDistance(p: Point, poly: Point[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++)
    d = Math.min(d, segmentDistance(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return d;
}

function gridCheck(
  walls: WallFootprint[],
  box: { x0: number; y0: number; x1: number; y1: number },
) {
  let overlaps = 0;
  const holes: Point[] = [];
  // Only footprints whose bounds reach the box can contain or border its points.
  const near = walls
    .map((w) => ({
      w,
      polygons: w.polygons.filter((poly) => {
        const xs = poly.map((q) => q.x);
        const ys = poly.map((q) => q.y);
        return (
          Math.min(...xs) <= box.x1 + 2 &&
          Math.max(...xs) >= box.x0 - 2 &&
          Math.min(...ys) <= box.y1 + 2 &&
          Math.max(...ys) >= box.y0 - 2
        );
      }),
    }))
    .filter((x) => x.polygons.length);
  const polys = near.flatMap((x) => x.polygons);
  for (let x = box.x0; x <= box.x1; x += 5)
    for (let y = box.y0; y <= box.y1; y += 5) {
      const p = { x, y };
      if (polys.some((poly) => edgeDistance(p, poly) <= 1)) continue;
      const inside = near.filter((n) => n.polygons.some((poly) => pointInPolygon(p, poly))).length;
      if (inside > 1) overlaps++;
      if (inside === 0) holes.push(p);
    }
  return { overlaps, holes };
}

const exterior = (p: PlanScene): PlanScene => ({
  ...p,
  walls: p.walls.map((w) => ({ ...w, kind: 'exterior', thickness_mm: EXTERIOR_WALL_MM })),
});

describe('IFC walls are the joined outlines (W1.06)', () => {
  it('each wall profile is its wallFaces polygon in the wall frame', () => {
    const p = exterior(
      planFrom([
        [0, 0, 4_000, 0],
        [0, 0, 0, 3_000],
      ]),
    );
    const an = analysePlan(p);
    const faces = wallFaces(p, an).faces;
    const walls = wallFootprints(planIfc(p, O));
    expect(walls).toHaveLength(2);
    for (const f of faces) {
      const g = an.walls.get(f.wall_id)!;
      const back = walls.find((w) => w.name === `Wall ${f.wall_id}`)!.polygons[0]!;
      expect(back).toHaveLength(f.polygon.length);
      back.forEach((q, i) => {
        expect(q.x).toBeCloseTo(f.polygon[i]!.x, 2);
        expect(q.y).toBeCloseTo(f.polygon[i]!.y, 2);
      });
      // The frame helper agrees with the read back (wall frame then IFC placement).
      const local = f.polygon.map(ifcWallFrame(g));
      expect(local[0]!.x).toBeCloseTo(
        (f.polygon[0]!.x - g.a.x) * g.dir.x + (f.polygon[0]!.y - g.a.y) * g.dir.y,
        6,
      );
    }
  });

  it('an L of two 230 mm walls: no point in both footprints, the outer corner square filled (AC-01)', () => {
    const p = exterior(
      planFrom([
        [0, 0, 4_000, 0],
        [0, 0, 0, 3_000],
      ]),
    );
    const walls = wallFootprints(planIfc(p, O));
    const h = EXTERIOR_WALL_MM / 2;
    const { overlaps } = gridCheck(walls, { x0: -400, y0: -400, x1: 600, y1: 600 });
    expect(overlaps).toBe(0);
    // Every point of the outer corner square is inside one footprint.
    const square = gridCheck(walls, { x0: -h, y0: -h, x1: h, y1: h });
    expect(square.holes).toEqual([]);
    expect(square.overlaps).toBe(0);
  });

  it('a T: the stem stops at the through wall face, which stays whole (AC-02)', () => {
    const p = exterior(
      planFrom([
        [-3_000, 0, 3_000, 0],
        [0, 0, 0, 2_000],
      ]),
    );
    const partition = {
      ...p,
      walls: p.walls.map((w) =>
        w.id === 'w2' ? { ...w, kind: 'interior' as const, thickness_mm: 115 } : w,
      ),
    };
    const walls = wallFootprints(planIfc(partition, O));
    const stem = walls.find((w) => w.name === 'Wall w2')!;
    const through = walls.find((w) => w.name === 'Wall w1')!;
    const stemMinY = Math.min(...stem.polygons.flat().map((q) => q.y));
    expect(Math.abs(stemMinY - EXTERIOR_WALL_MM / 2)).toBeLessThanOrEqual(1);
    // The through wall's band is covered by the through wall under the junction.
    const h = EXTERIOR_WALL_MM / 2;
    for (let x = -300; x <= 300; x += 5)
      for (let y = -h + 2; y <= h - 2; y += 5)
        expect(through.polygons.some((poly) => pointInPolygon({ x, y }, poly))).toBe(true);
    expect(gridCheck(walls, { x0: -500, y0: -400, x1: 500, y1: 600 }).overlaps).toBe(0);
  });

  it('a cross (X) and a star of five: no overlap and no fallback (AC-03)', () => {
    const cross = planFrom([
      [-2_000, 0, 0, 0],
      [0, 0, 2_000, 0],
      [0, -2_000, 0, 0],
      [0, 0, 0, 2_000],
    ]);
    const star = planFrom(
      [0, 72, 144, 216, 288].map((deg) => {
        const [x, y] = polar([0, 0], 2_000, deg + 10);
        return [0, 0, x, y] as Seg;
      }),
    );
    for (const p of [cross, star]) {
      const text = planIfc(p, O);
      expect(text).not.toContain("IFCLABEL('fallback')");
      expect(text).toContain("IFCLABEL('resolved')");
      const walls = wallFootprints(text);
      expect(walls).toHaveLength(p.walls.length);
      const r = gridCheck(walls, { x0: -400, y0: -400, x1: 400, y1: 400 });
      expect(r.overlaps).toBe(0);
      // No notch at the centre: the hub is covered.
      expect(gridCheck(walls, { x0: -40, y0: -40, x1: 40, y1: 40 }).holes).toEqual([]);
    }
  });

  it('keeps one IfcWall per plan wall when T junctions split walls into pieces (AC-04)', () => {
    const p = planFrom([
      [0, 0, 6_000, 0],
      [2_000, 0, 2_000, 3_000],
      [4_000, 0, 4_000, 3_000],
    ]);
    const walls = wallFootprints(planIfc(p, O));
    expect(walls).toHaveLength(p.walls.length);
    expect(walls.find((w) => w.name === 'Wall w1')!.polygons.length).toBeGreaterThanOrEqual(3);
  });

  it('a door 100 mm from an L corner and a window in a partition keep their openings and voids (AC-05)', () => {
    let p = exterior(
      planFrom([
        [0, 0, 4_000, 0],
        [0, 0, 0, 3_000],
        [2_000, 0, 2_000, 3_000],
      ]),
    );
    p = {
      ...p,
      walls: p.walls.map((w) =>
        w.id === 'w3' ? { ...w, kind: 'interior' as const, thickness_mm: 115 } : w,
      ),
    };
    p = applyPlanCommands(p, [
      {
        type: 'add_opening',
        opening: {
          wall_id: 'w1',
          kind: 'door',
          // The door's near edge is 100 mm from the corner's outer face line.
          offset_mm: 100 + 450,
          width_mm: 900,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: 1,
        },
      },
      {
        type: 'add_opening',
        opening: {
          wall_id: 'w3',
          kind: 'window',
          offset_mm: 1_500,
          width_mm: 1_000,
          height_mm: 1_200,
          sill_mm: 900,
          swing: 'none',
          side: 1,
        },
      },
    ]);
    expect(p.openings).toHaveLength(2);
    const text = planIfc(p, O);
    const e = entities(text);
    const lines = [...e.entries()];
    const holes = lines.filter(([, b]) => b.startsWith('IFCOPENINGELEMENT('));
    expect(holes).toHaveLength(p.openings.length);
    const wallOf = new Map(
      lines
        .filter(([, b]) => b.startsWith('IFCWALL('))
        .map(([id, b]) => [id, args(b)[2]!.replace(/'/g, '')]),
    );
    const voids = lines
      .filter(([, b]) => b.startsWith('IFCRELVOIDSELEMENT('))
      .map(([, b]) => ({ wall: wallOf.get(args(b)[4]!), hole: args(b)[5]! }));
    expect(voids).toHaveLength(2);
    // Each hole voids the wall its opening sits on.
    for (const [id, b] of holes) {
      const opId = args(b)[2]!.replace(/'/g, '').replace('Opening ', '');
      const op = p.openings.find((o) => o.id === opId)!;
      expect(voids.find((v) => v.hole === id)?.wall).toBe(`Wall ${op.wall_id}`);
    }
    expect(lines.filter(([, b]) => b.startsWith('IFCDOOR('))).toHaveLength(1);
    expect(lines.filter(([, b]) => b.startsWith('IFCWINDOW('))).toHaveLength(1);
    expect(lines.filter(([, b]) => b.startsWith('IFCRELFILLSELEMENT('))).toHaveLength(2);
    // The joined walls still meet cleanly at the corner beside the door.
    expect(gridCheck(wallFootprints(text), { x0: -300, y0: -300, x1: 900, y1: 400 }).overlaps).toBe(
      0,
    );
  });

  it('marks an unresolvable join Join = fallback and still exports; PL-GEO-06 still raised (AC-06)', () => {
    const p = planFrom([
      [0, 0, 3_000, 0],
      [0, 0, 3_000, 20],
    ]);
    const text = planIfc(p, O);
    expect(text).toContain("IFCPROPERTYSINGLEVALUE('Join',$,IFCLABEL('fallback'),$)");
    expect(wallFootprints(text)).toHaveLength(2);
    expect(validatePlan(p).some((f) => f.rule_id === 'PL-GEO-06')).toBe(true);
  });

  it('an angled plan: no point in two footprints (AC-08)', () => {
    const p = angledHundredPlan();
    const walls = wallFootprints(planIfc(p, O));
    expect(walls).toHaveLength(p.walls.length);
    const pts = walls.flatMap((w) => w.polygons.flat());
    const box = {
      x0: Math.floor(Math.min(...pts.map((q) => q.x))),
      y0: Math.floor(Math.min(...pts.map((q) => q.y))),
      x1: Math.ceil(Math.max(...pts.map((q) => q.x))),
      y1: Math.ceil(Math.max(...pts.map((q) => q.y))),
    };
    // Every corner of the plan, sampled around each node.
    let overlaps = 0;
    for (const n of p.nodes) {
      const r = gridCheck(walls, {
        x0: Math.max(box.x0, n.x_mm - 300),
        y0: Math.max(box.y0, n.y_mm - 300),
        x1: Math.min(box.x1, n.x_mm + 300),
        y1: Math.min(box.y1, n.y_mm + 300),
      });
      overlaps += r.overlaps;
    }
    expect(overlaps).toBe(0);
  });

  it('writes path connections for walls meeting at a corner', () => {
    const p = planFrom([
      [0, 0, 4_000, 0],
      [4_000, 0, 4_000, 3_000],
      [2_000, 0, 2_000, 3_000],
    ]);
    const c = wallConnections(analysePlan(p));
    const pairs = c.map((x) => `${x.a.wall_id}:${x.a.type}-${x.b.wall_id}:${x.b.type}`).sort();
    expect(pairs).toEqual(['w1:ATEND-w2:ATSTART', 'w1:ATPATH-w3:ATSTART']);
    const text = planIfc(p, O);
    expect(text.match(/IFCRELCONNECTSPATHELEMENTS\(/g)).toHaveLength(2);
    expect(text).toContain(',(),(),.ATSTART.,.ATEND.)');
  });
});

describe('IFC stairs (W1.06)', () => {
  it('writes one IfcStair per non-spiral stair, in the lower storey, from its treads (AC-07)', () => {
    const base = twoFloorsWithStair();
    const straight = base.stairs[0]!;
    const p: PlanScene = {
      ...base,
      stairs: [...base.stairs, { ...straight, id: 'spiral1', kind: 'spiral' }],
    };
    const text = planIfc(p, O);
    const stairs = text.split('\n').filter((l) => l.includes('=IFCSTAIR('));
    expect(stairs).toHaveLength(1);
    expect(stairs[0]).toContain(`'Stair ${straight.id}'`);
    expect(stairs[0]).toContain('.STRAIGHT_RUN_STAIR.');
    // Its body has one solid per tread and landing.
    const e = entities(text);
    const a = args(stairs[0]!.slice(stairs[0]!.indexOf('=') + 1, -1));
    const rep = args(e.get(refs(args(e.get(a[6]!)!)[2]!)[0]!)!);
    expect(refs(rep[3]!)).toHaveLength(stairSolids(straight, p.levels).length);
    // Contained in the lower level's storey.
    const id = stairs[0]!.slice(0, stairs[0]!.indexOf('='));
    const storeyOf = (levelId: string) =>
      [...e.entries()].find(
        ([, b]) =>
          b.startsWith('IFCBUILDINGSTOREY(') && args(b)[2] === `'${levelName(p, levelId)}'`,
      )?.[0];
    const lower = storeyOf(straight.from_level_id)!;
    const rel = [...e.values()].find(
      (b) => b.startsWith('IFCRELCONTAINEDINSPATIALSTRUCTURE(') && refs(args(b)[4]!).includes(id),
    )!;
    expect(args(rel)[5]).toBe(lower);
  });

  it('is the same text for the same plan (AC-09)', () => {
    const p = twoFloorsWithStair();
    expect(planIfc(p, O)).toBe(planIfc(p, O));
  });

  it('a name with an apostrophe and Devanagari stays valid STEP text', () => {
    const p = { ...twoFloorsWithStair(), name: "Meera's घर" };
    const text = planIfc(p, O);
    expect(text).toContain("'Meera''s \\X2\\0918\\X0\\\\X2\\0930\\X0\\'");
  });
});

const levelName = (p: PlanScene, id: string) => p.levels.find((l) => l.id === id)!.name;
