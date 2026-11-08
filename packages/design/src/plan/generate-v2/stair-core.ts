import type { PlanFinding, PlanLevel, PlanStair } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { createBlankPlan, DEFAULT_WALL_HEIGHT_MM, planLength } from '../model';
import { STAIR_RULES, stairFindings, stairGeometry, suggestRiserCount } from '../stairs';
import { bbox, type Rect } from './geom';

/**
 * The stair core (DS-021 sub-task 5): one stair hall in the same place on every floor, holding a
 * stair from DS-015's geometry and a landing strip where the stair starts and arrives. The hall is
 * a fixed room the layout search works round. Everything here is in the layout's local frame
 * (entrance side at the top, the buildable rectangle from 0 to W and 0 to D).
 *
 * Values (D-DS-177): the stair is as narrow and as shallow as the verified checks allow (width
 * PL-STAIR-03, going PL-STAIR-02, Model Building Bye-Laws 2016); the floor to floor height is
 * DS-015's default level height (the plan's default wall height, slab not known so 0, D-DS-130);
 * the riser count is `suggestRiserCount`. The landing strip depth is a Tatva assumption: at least
 * the stair width (as PL-STAIR-04's assumption) plus room for a door beside it.
 */

export const STAIR_WIDTH_MM = STAIR_RULES.width_min.value;
export const STAIR_GOING_MM = STAIR_RULES.going_min.value;
/** Floor to floor for generated floors: DS-015's default level height (assumption, labelled). */
export const FLOOR_TO_FLOOR_MM = DEFAULT_WALL_HEIGHT_MM;
/** Depth of the landing strip where the stair starts and arrives (Tatva assumption). */
export const LANDING_STRIP_MM = 1_200;
/** Clearance between the stair and the hall's wall lines: half an outer wall (115 mm) rounded up
 * to the 50 mm step, so the stair and its floor opening stay inside the hall's inner faces
 * (Tatva assumption). */
export const HALL_MARGIN_MM = 150;
/** The stair kinds the generator tries, in order (straight first: the smallest hall). */
export const GENERATED_STAIR_KINDS = ['straight', 'dog_leg'] as const;
export type GeneratedStairKind = (typeof GENERATED_STAIR_KINDS)[number];

export interface StairSpec {
  kind: GeneratedStairKind;
  risers: number;
  rise_mm: number;
  /** The stair's footprint along the walking direction and across it. */
  along_mm: number;
  across_mm: number;
  /** The hall: footprint plus landing strip(s). */
  hall_along_mm: number;
  hall_across_mm: number;
}

export interface StairTry {
  kind: GeneratedStairKind;
  /** Regulation-basis stair findings (PL-STAIR-01 to 05) for this kind; empty when it passes. */
  issues: PlanFinding[];
}

const LEVELS = (rise: number): PlanLevel[] => [
  {
    id: 'l1',
    name: 'Ground floor',
    order: 0,
    elevation: { value_mm: 0, provenance: null },
    wall_height: null,
    slab_mm: null,
    underlay: null,
  },
  {
    id: 'l2',
    name: 'First floor',
    order: 1,
    elevation: { value_mm: rise, provenance: planLength(rise, 'user').provenance },
    wall_height: null,
    slab_mm: null,
    underlay: null,
  },
];

/** A stair of a kind between two levels `rise` apart, at the origin walking up the sheet. */
export function trialStair(kind: GeneratedStairKind, rise: number): PlanStair {
  const risers = suggestRiserCount(rise);
  const treads = kind === 'straight' ? risers - 1 : risers - 2;
  return {
    id: 'stair1',
    from_level_id: 'l1',
    to_level_id: 'l2',
    kind,
    x_mm: 0,
    y_mm: 0,
    rotation_deg: 0,
    width: planLength(STAIR_WIDTH_MM, 'ai_estimate'),
    run: planLength(Math.max(1, treads * STAIR_GOING_MM), 'ai_estimate'),
    risers,
    riser_mm: Math.round(rise / risers),
    tread_mm: STAIR_GOING_MM,
    landing_mm: null,
    turn: null,
  };
}

/** The regulation-basis stair checks (DS-015's `stairFindings`) for one kind. */
export function stairIssues(kind: GeneratedStairKind, rise: number): PlanFinding[] {
  const plan = {
    ...createBlankPlan('stair check'),
    levels: LEVELS(rise),
    stairs: [trialStair(kind, rise)],
  };
  return stairFindings(plan, []).filter(
    (f) => f.basis === 'regulation' && /^PL-STAIR-0[1-5]$/.test(f.rule_id),
  );
}

/**
 * The first kind (straight, then U with a landing) whose stair passes every regulation-basis
 * stair check for a rise; a candidate that fails one is dropped (sub-task 5). Null when none
 * passes.
 */
export function chooseStair(rise: number = FLOOR_TO_FLOOR_MM): {
  spec: StairSpec | null;
  tried: StairTry[];
} {
  const tried: StairTry[] = [];
  for (const kind of GENERATED_STAIR_KINDS) {
    const issues = stairIssues(kind, rise);
    tried.push({ kind, issues });
    if (issues.length) continue;
    const s = trialStair(kind, rise);
    const g = stairGeometry(s, LEVELS(rise));
    const b = bbox(g.footprint);
    const along = Math.round(b.y1 - b.y0);
    const across = Math.round(b.x1 - b.x0);
    const M = HALL_MARGIN_MM;
    const ends = kind === 'straight' ? 2 * LANDING_STRIP_MM : LANDING_STRIP_MM + M;
    return {
      spec: {
        kind,
        risers: s.risers,
        rise_mm: rise,
        along_mm: along,
        across_mm: across,
        hall_along_mm: snapUp(along + ends),
        hall_across_mm: snapUp(across + 2 * M),
      },
      tried,
    };
  }
  return { spec: null, tried };
}

export type CoreFamily = 'entrance' | 'centre' | 'rear';
export type CoreSide = 'left' | 'right';
export type CoreKind = 'internal' | 'external';
/** Which side of the hall the landing strip (the stair's start) is on. */
export type StripFace = 'up' | 'down' | 'left' | 'right';
export type Seg = [Point, Point];

export interface StairCore {
  key: string;
  family: CoreFamily;
  side: CoreSide;
  kind: CoreKind;
  face: StripFace;
  hall: Rect;
  /** Where the stair starts (on the floor below) and where it arrives (on the floor above). */
  footStrip: Rect;
  headStrip: Rect;
  /** The stair's start corner and turn in the local frame (DS-015's frame, D-DS-131). */
  x_mm: number;
  y_mm: number;
  rotation_deg: 0 | 90 | 180 | 270;
  spec: StairSpec;
}

const snapUp = (v: number) => Math.ceil(v / 50) * 50;
const ROT: Record<StripFace, 0 | 90 | 180 | 270> = { down: 0, left: 90, up: 180, right: 270 };
const snap = (v: number) => Math.round(v / 50) * 50;

export const CORE_TITLE: Record<CoreKind, Record<CoreFamily, string>> = {
  internal: {
    entrance: 'Stair beside the entrance',
    centre: 'Stair at the centre',
    rear: 'Stair at the rear',
  },
  external: {
    entrance: 'Outside stair at the front',
    centre: 'Outside stair at the side',
    rear: 'Outside stair at the rear',
  },
};

/** One core: the hall on a side wall at a family's height, its strip facing `face`. */
export function makeCore(
  W: number,
  D: number,
  spec: StairSpec,
  family: CoreFamily,
  side: CoreSide,
  kind: CoreKind,
  face: StripFace,
): StairCore | null {
  const vertical = face === 'up' || face === 'down';
  const hw = vertical ? spec.hall_across_mm : spec.hall_along_mm;
  const hd = vertical ? spec.hall_along_mm : spec.hall_across_mm;
  // Leave room beside and in front of the hall for rooms (the layout's least band is 3 m).
  if (W - hw < 2_400 || D - hd < 3_000) return null;
  const x0 = side === 'left' ? 0 : W - hw;
  const y0 = family === 'entrance' ? 0 : family === 'rear' ? D - hd : snap((D - hd) / 2);
  const hall: Rect = { x0, x1: x0 + hw, y0, y1: y0 + hd };
  const S = LANDING_STRIP_MM;
  const strip = (f: StripFace): Rect =>
    f === 'down'
      ? { ...hall, y0: hall.y1 - S }
      : f === 'up'
        ? { ...hall, y1: hall.y0 + S }
        : f === 'left'
          ? { ...hall, x1: hall.x0 + S }
          : { ...hall, x0: hall.x1 - S };
  const opposite: Record<StripFace, StripFace> = {
    up: 'down',
    down: 'up',
    left: 'right',
    right: 'left',
  };
  const foot = strip(face);
  const head = spec.kind === 'straight' ? strip(opposite[face]) : foot;
  const M = HALL_MARGIN_MM;
  const start =
    face === 'down'
      ? { x: hall.x0 + M, y: hall.y1 - S }
      : face === 'up'
        ? { x: hall.x1 - M, y: hall.y0 + S }
        : face === 'left'
          ? { x: hall.x0 + S, y: hall.y0 + M }
          : { x: hall.x1 - S, y: hall.y1 - M };
  return {
    key: `${kind}-${family}-${side}-${face}`,
    family,
    side,
    kind,
    face,
    hall,
    footStrip: foot,
    headStrip: head,
    x_mm: start.x,
    y_mm: start.y,
    rotation_deg: ROT[face],
    spec,
  };
}

/**
 * Candidate cores for a stair choice, in a fixed order per family (sub-task 5): beside the
 * entrance on a side wall, at the centre of a side wall between the zones, at the rear of a side
 * wall; left before right. An internal stair's strip faces into the home; an external stair's
 * strip faces out (its own outside door), so the person climbs from outside to the floor above.
 */
export function coreCandidates(
  W: number,
  D: number,
  spec: StairSpec,
  kind: CoreKind,
  family: CoreFamily,
): StairCore[] {
  const faces = (side: CoreSide): StripFace[] => {
    const inward: StripFace = side === 'left' ? 'right' : 'left';
    const outward: StripFace = side === 'left' ? 'left' : 'right';
    if (kind === 'internal') return family === 'entrance' ? ['down', inward] : ['up', inward];
    return family === 'entrance'
      ? ['up', outward]
      : family === 'rear'
        ? [outward, 'down']
        : [outward];
  };
  const out: StairCore[] = [];
  for (const side of ['left', 'right'] as const)
    for (const face of faces(side)) {
      const c = makeCore(W, D, spec, family, side, kind, face);
      if (c) out.push(c);
    }
  return out;
}

const onBoundary = (a: Point, b: Point, W: number, D: number) =>
  (a.x === b.x && (a.x === 0 || a.x === W)) || (a.y === b.y && (a.y === 0 || a.y === D));

/** A strip's edges other than the one it shares with the stair's flights, split into those
 * inside the home and those on the outer walls. */
export function stripEdges(
  core: StairCore,
  strip: Rect,
  W: number,
  D: number,
): { inner: Seg[]; outer: Seg[] } {
  const h = core.hall;
  const r = strip;
  const sides: Seg[] = [
    [
      { x: r.x0, y: r.y0 },
      { x: r.x1, y: r.y0 },
    ],
    [
      { x: r.x1, y: r.y0 },
      { x: r.x1, y: r.y1 },
    ],
    [
      { x: r.x1, y: r.y1 },
      { x: r.x0, y: r.y1 },
    ],
    [
      { x: r.x0, y: r.y1 },
      { x: r.x0, y: r.y0 },
    ],
  ];
  const inner: Seg[] = [];
  const outer: Seg[] = [];
  for (const s of sides) {
    const [a, b] = s;
    // The edge towards the flights lies inside the hall, not on its outline.
    const onHall =
      (a.x === b.x && (a.x === h.x0 || a.x === h.x1)) ||
      (a.y === b.y && (a.y === h.y0 || a.y === h.y1));
    if (!onHall) continue;
    (onBoundary(a, b, W, D) ? outer : inner).push(s);
  }
  return { inner, outer };
}

export const rectPoly = (r: Rect): Point[] => [
  { x: r.x0, y: r.y0 },
  { x: r.x1, y: r.y0 },
  { x: r.x1, y: r.y1 },
  { x: r.x0, y: r.y1 },
];

/**
 * The buildable rectangle less the hall (sub-task 4: the floor the rooms are laid out in), as a
 * ring in the same turning as the frame's rectangle. The hall always touches a side wall.
 */
export function carveHall(W: number, D: number, h: Rect): Point[] {
  const P = (x: number, y: number) => ({ x, y });
  if (h.x0 === 0) {
    if (h.y0 === 0) return [P(h.x1, 0), P(W, 0), P(W, D), P(0, D), P(0, h.y1), P(h.x1, h.y1)];
    if (h.y1 === D) return [P(0, 0), P(W, 0), P(W, D), P(h.x1, D), P(h.x1, h.y0), P(0, h.y0)];
    return [
      P(0, 0),
      P(W, 0),
      P(W, D),
      P(0, D),
      P(0, h.y1),
      P(h.x1, h.y1),
      P(h.x1, h.y0),
      P(0, h.y0),
    ];
  }
  if (h.y0 === 0) return [P(0, 0), P(h.x0, 0), P(h.x0, h.y1), P(W, h.y1), P(W, D), P(0, D)];
  if (h.y1 === D) return [P(0, 0), P(W, 0), P(W, h.y0), P(h.x0, h.y0), P(h.x0, D), P(0, D)];
  return [P(0, 0), P(W, 0), P(W, h.y0), P(h.x0, h.y0), P(h.x0, h.y1), P(W, h.y1), P(W, D), P(0, D)];
}
