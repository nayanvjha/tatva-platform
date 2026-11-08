import type { Facing, PlanOpening, PlanScene, RoomType } from '@tatva/contracts';
import { planFrom, type Seg } from '../../fixtures/angled-plans';
import { DEFAULT_BRIEF } from '../../language';
import { planLength, provenance } from '../../model';
import type { KnownBugId } from '../known-bugs';

/**
 * The geometry corpus (DS-016 sub-task 7): hand-made plans, each with exact expected results.
 * One fixture per file in `fixtures/`, listed in `index.ts`. See `docs/architecture/design-studio.md`
 * ("Geometry robustness suite") for how to add one.
 */

export const CORPUS_CATEGORIES = {
  rectangles: 'Simple rectangles',
  l_u_t: 'L, U and T plans',
  courtyards: 'Courtyards',
  islands: 'A room with a free-standing island',
  t_junctions: 'T-junction-heavy plans',
  angles: 'Walls at 30, 45 and 60 degrees and odd angles',
  triangles: 'Triangles and trapezoids',
  near_parallel: 'Near-parallel walls',
  tolerance: 'Ends just inside and just outside tolerance',
  overlaps: 'Overlapping collinear walls',
  open_rooms: 'Open rooms',
  doors: 'Doors that do not fit',
  unreachable: 'Unreachable rooms',
  plot: 'Plot overflow',
  generator: 'Every PS-1 generator variant for 1 to 4 bedrooms (frozen)',
  limits: 'One plan at each per-level limit',
  vastu: 'Vastu preferences on and off',
  regressions: 'Counterexamples the properties found (bug-NN)',
} as const;
export type CorpusCategory = keyof typeof CORPUS_CATEGORIES;

export interface CorpusExpected {
  /** Closed rooms (rooms that found their own area). */
  rooms: number;
  /** Bounded faces (closed areas, labelled or not); null only on a regression fixture whose
   * fixed count is for the fixer to pin. */
  faces: number | null;
  /** Area per room id in mm² (tolerance 1 mm²); null: not closed. */
  areas: Record<string, number | null>;
  /** Every finding's rule id, sorted, one entry per finding; null as for `faces`. */
  findings: string[] | null;
}

export interface CorpusFixture {
  id: string;
  category: CorpusCategory;
  description: string;
  plan: PlanScene;
  expected: CorpusExpected;
  /** A listed engine bug this fixture shows; the corpus test then expects it to fail. */
  knownBug?: KnownBugId;
  /** A further check for the fixed behaviour; returns a plain sentence when it fails. */
  check?: (plan: PlanScene) => string | null;
}

export interface RoomSpec {
  name: string;
  at: readonly [number, number];
  type?: RoomType;
}

export interface OpeningSpec {
  /** The wall id (`w1` is the first segment). */
  wall: string;
  /** Centre, from the wall's first end, in mm. */
  at: number;
  width: number;
  kind?: PlanOpening['kind'];
}

export interface PlanSpec {
  segs: readonly Seg[];
  rooms?: readonly RoomSpec[];
  openings?: readonly OpeningSpec[];
  plot?: readonly [number, number];
  facing?: Facing;
  vastu?: boolean;
}

/** A plan from wall segments, room pins and openings (no command, so no snapping). */
export function buildPlan(spec: PlanSpec, name = 'Corpus'): PlanScene {
  const base = planFrom(
    spec.segs,
    (spec.rooms ?? []).map((r) => ({ name: r.name, at: r.at, type: r.type ?? 'other' })),
    name,
  );
  const openings: PlanOpening[] = (spec.openings ?? []).map((o, i) => {
    const kind = o.kind ?? 'door';
    return {
      id: `op${i + 1}`,
      wall_id: o.wall,
      kind,
      offset_mm: o.at,
      width_mm: o.width,
      height_mm: kind === 'window' ? 1_200 : 2_100,
      sill_mm: kind === 'window' ? 900 : 0,
      swing: kind === 'door' ? 'left' : 'none',
      side: 1,
      provenance: provenance('user', o.width),
    };
  });
  return {
    ...base,
    openings,
    plot: spec.plot
      ? {
          width: planLength(spec.plot[0], 'user'),
          depth: planLength(spec.plot[1], 'user'),
          outline: null,
          road_sides: [],
          rule_set_id: null,
        }
      : null,
    facing: spec.facing ?? null,
    brief: spec.vastu === undefined ? null : { ...DEFAULT_BRIEF, vastu: spec.vastu },
  };
}

/** Closed loop of walls through the points, in order. */
export function ring(points: readonly (readonly [number, number])[]): Seg[] {
  return points.map((p, i) => {
    const q = points[(i + 1) % points.length]!;
    return [p[0], p[1], q[0], q[1]] as const;
  });
}

/** An axis-aligned rectangle's four walls, clockwise on screen from the top-left corner. */
export function rect(x: number, y: number, w: number, h: number): Seg[] {
  return ring([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);
}

export function fixture(f: CorpusFixture): CorpusFixture {
  return f;
}
