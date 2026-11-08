import type {
  PlanFinding,
  PlanLevel,
  PlanScene,
  PlanSource,
  PlanStair,
  PlanStairKind,
  PlanVoid,
} from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, pointInFace, type PlanAnalysis } from './analyse';
import { PlanCommandError } from './errors';
import { nextPlanId, planLength, provenance } from './model';
import { polygonOverlapArea, ringArea } from './offset';

/**
 * Stairs (DS-015 sub-tasks 4, 5, 7 and 8). A stair joins two levels; its geometry is computed from
 * the stored shape and the two levels' elevations, never typed in twice. Every check value carries
 * its source (D-DS-133); the landing value is a labelled Tatva assumption (D-DS-134).
 *
 * Frame (D-DS-131): `x_mm`, `y_mm` is the start corner, at the foot of the first flight on the
 * left-hand side when walking up. `rotation_deg` turns the walking direction clockwise on screen
 * from "up the sheet": 0 walks towards smaller y, 90 towards larger x. The stair's width lies to
 * the walker's right. A flight of n risers has n - 1 treads when it ends on a landing or a floor.
 */

// ---------------------------------------------------------------------------------------------
// Rule values and their sources.

/** One stair value with where it comes from. `basis` is `regulation` only for a value read in its
 * primary source (DS-017 row VERIFIED); otherwise `assumption`, labelled as such. */
export interface StairRule {
  id: string;
  value: number;
  unit: 'mm' | 'count';
  basis: 'regulation' | 'assumption';
  /** The finding's source string: document, edition, clause, URL and date read, or the label. */
  source: string;
}

const MBBL_URL =
  'https://www.mohua.gov.in/static/uploads/2026/07/0e33558a9326c8a89f945cae00cc3647.pdf';

/** The Model Building Bye-Laws 2016 (TCPO, Ministry of Housing and Urban Affairs): national
 * advisory guidance, not the local bye-law. Rows from DS-017's VERIFIED table, read 8 Nov 2026. */
function mbbl(clause: string, row: string): string {
  return `Model Building Bye-Laws 2016 (TCPO, Ministry of Housing and Urban Affairs; national advisory model, not your city's bye-law), clause ${clause}; ${MBBL_URL}; read 8 November 2026 (DS-017 row ${row})`;
}

export const STAIR_ASSUMPTION_LABEL = 'Tatva assumption, not a code value';

export const STAIR_RULES = {
  /** PL-STAIR-01: maximum riser height. */
  riser_max: {
    id: 'PL-STAIR-01',
    value: 190,
    unit: 'mm',
    basis: 'regulation',
    source: mbbl('4.17.4.1, p.57', 'NAT-IN-MBBL16-STAIR-RISER-01'),
  },
  /** PL-STAIR-02: minimum going (tread, without nosing). */
  going_min: {
    id: 'PL-STAIR-02',
    value: 250,
    unit: 'mm',
    basis: 'regulation',
    source: mbbl('4.17.3, p.57', 'NAT-IN-MBBL16-STAIR-TREAD-01'),
  },
  /** PL-STAIR-03: minimum clear width for a dwelling. The clause's note allows 750 mm for row
   * housing of up to two storeys (row NAT-IN-MBBL16-STAIR-WIDTH-02); Tatva does not know the
   * building type yet, so the message names it. */
  width_min: {
    id: 'PL-STAIR-03',
    value: 1_000,
    unit: 'mm',
    basis: 'regulation',
    source: mbbl('4.17.2 item A, p.57', 'NAT-IN-MBBL16-STAIR-WIDTH-01'),
  },
  /** PL-STAIR-04: landing depth at least the stair width. The Model Building Bye-Laws set no
   * landing depth for dwellings (DS-017 gap `landing_min_mm`), so this is a Tatva assumption. */
  landing_min: {
    id: 'PL-STAIR-04',
    value: 0,
    unit: 'mm',
    basis: 'assumption',
    source: `${STAIR_ASSUMPTION_LABEL}: a landing at least as deep as the stair is wide. No landing depth for dwellings was found in the Model Building Bye-Laws 2016 (DS-017, read 8 November 2026)`,
  },
  /** PL-STAIR-05: maximum risers in one flight (chapter 4; the high-rise chapter 5.4.3(d) allows
   * 15, row NAT-IN-MBBL16-STAIR-RISERS-02, and is not used for homes). */
  risers_per_flight_max: {
    id: 'PL-STAIR-05',
    value: 12,
    unit: 'count',
    basis: 'regulation',
    source: mbbl('4.17.4.1, p.57', 'NAT-IN-MBBL16-STAIR-RISERS-01'),
  },
} as const satisfies Record<string, StairRule>;

/** Bounds the commands accept (Tatva ASSUMPTIONS for a sane drawing, not code values, D-DS-132). */
export const STAIR_LIMITS = {
  width_mm: [600, 3_000],
  going_mm: [200, 400],
  risers: [2, 40],
  riser_mm: [100, 250],
  landing_mm: [600, 5_000],
} as const;

/** The kinds the engine draws. Spiral stairs are out of scope (DS-015 section 18). */
export const DRAWN_STAIR_KINDS: readonly PlanStairKind[] = [
  'straight',
  'l_turn',
  'dog_leg',
  'u_turn',
];

export const STAIR_KIND_LABEL: Record<PlanStairKind, string> = {
  straight: 'Straight',
  l_turn: 'L with a landing',
  dog_leg: 'U with a landing (dog-leg)',
  u_turn: 'U with a landing',
  spiral: 'Spiral (not drawn yet)',
};

// ---------------------------------------------------------------------------------------------
// Geometry.

export interface StairFlight {
  risers: number;
  treads: number;
  /** The flight's outline (four corners). */
  polygon: Point[];
  /** One line per riser, foot first. */
  riser_lines: [Point, Point][];
}

export interface StairGeometry {
  stair_id: string;
  /** Floor to floor, from the two levels' elevations; null when a level is missing. */
  rise_mm: number | null;
  /** `rise_mm / risers`, unrounded; null when a level is missing. */
  riser_height_mm: number | null;
  flights: StairFlight[];
  landings: Point[][];
  /** The whole stair's outline on plan. */
  footprint: Point[];
  footprint_area_mm2: number;
  /** The walking line, foot to head, through each flight's centre. */
  walking_line: Point[];
  /** The arrow at the head end of the walking line. */
  arrow: { tip: Point; left: Point; right: Point };
  /** The cut line drawn across the first flight on the lower level. */
  cut: [Point, Point];
  /** Where a person stands to step on (300 mm before the first riser), on the lower level. */
  foot: Point;
  /** Where a person steps off (300 mm past the last riser), on the upper level. */
  head: Point;
  /** The landing depth used (the stair width when not given); null for a straight stair. */
  landing_mm: number | null;
}

const STAND_MM = 300;

function dirOf(rotationDeg: number): Point {
  const a = (rotationDeg * Math.PI) / 180;
  // (0, -1) turned clockwise on screen (y down).
  return { x: Math.round(Math.sin(a) * 1e9) / 1e9, y: Math.round(-Math.cos(a) * 1e9) / 1e9 };
}

/** Suggested first flight size for a turning stair: the larger half. */
export function splitRisers(risers: number): [number, number] {
  const n1 = Math.ceil(risers / 2);
  return [n1, risers - n1];
}

/** The rise between a stair's two levels (to minus from), or null if either level is missing. */
export function stairRise(
  stair: Pick<PlanStair, 'from_level_id' | 'to_level_id'>,
  levels: readonly PlanLevel[],
): number | null {
  const from = levels.find((l) => l.id === stair.from_level_id);
  const to = levels.find((l) => l.id === stair.to_level_id);
  if (!from || !to) return null;
  return to.elevation.value_mm - from.elevation.value_mm;
}

/**
 * The stair's plan geometry (pure, deterministic). Straight: one flight. L (`l_turn`): two flights
 * at right angles round a landing `landing_mm` deep along the first flight. U (`dog_leg` and
 * `u_turn`, drawn alike with no well between the flights, D-DS-131): two flights side by side
 * round a landing across both. The second flight turns to `turn` (right when not given).
 */
export function stairGeometry(stair: PlanStair, levels: readonly PlanLevel[]): StairGeometry {
  const rise = stairRise(stair, levels);
  const w = stair.width.value_mm;
  const g = stair.tread_mm;
  const R = stair.risers;
  const d = dirOf(stair.rotation_deg);
  const right = { x: -d.y, y: d.x };
  const left = stair.turn === 'left';
  // Local (u along the walk, v to the right) to plan; a left turn mirrors v about the centre line.
  const P = (u: number, v: number): Point => {
    const vv = left ? w - v : v;
    return {
      x: stair.x_mm + u * d.x + vv * right.x,
      y: stair.y_mm + u * d.y + vv * right.y,
    };
  };
  const rect = (u0: number, u1: number, v0: number, v1: number) => [
    P(u0, v0),
    P(u1, v0),
    P(u1, v1),
    P(u0, v1),
  ];
  const flights: StairFlight[] = [];
  const landings: Point[][] = [];
  let footprint: Point[];
  let walking: Point[];
  let head: Point;
  let landing: number | null = null;
  const kind = stair.kind;
  if (kind === 'straight' || kind === 'spiral') {
    const t = R - 1;
    const a = t * g;
    flights.push({
      risers: R,
      treads: t,
      polygon: rect(0, a, 0, w),
      riser_lines: Array.from({ length: R }, (_, k) => [P(k * g, 0), P(k * g, w)]),
    });
    footprint = rect(0, a, 0, w);
    walking = [P(0, w / 2), P(a, w / 2)];
    head = P(a + STAND_MM, w / 2);
  } else {
    const [n1, n2] = splitRisers(R);
    const a1 = (n1 - 1) * g;
    const a2 = (n2 - 1) * g;
    const L = stair.landing_mm?.value_mm ?? w;
    landing = L;
    flights.push({
      risers: n1,
      treads: n1 - 1,
      polygon: rect(0, a1, 0, w),
      riser_lines: Array.from({ length: n1 }, (_, k) => [P(k * g, 0), P(k * g, w)]),
    });
    if (kind === 'l_turn') {
      const u0 = a1 + L - w;
      landings.push(rect(a1, a1 + L, 0, w));
      flights.push({
        risers: n2,
        treads: n2 - 1,
        polygon: rect(u0, a1 + L, w, w + a2),
        riser_lines: Array.from({ length: n2 }, (_, k) => [P(u0, w + k * g), P(a1 + L, w + k * g)]),
      });
      // A landing shallower than the stair is wide pushes the second flight back over the first
      // (PL-STAIR-04 flags it); the outline then covers both.
      footprint =
        u0 > 0
          ? [P(0, 0), P(a1 + L, 0), P(a1 + L, w + a2), P(u0, w + a2), P(u0, w), P(0, w)]
          : [P(Math.min(0, u0), 0), P(a1 + L, 0), P(a1 + L, w + a2), P(Math.min(0, u0), w + a2)];
      walking = [P(0, w / 2), P(u0 + w / 2, w / 2), P(u0 + w / 2, w + a2)];
      head = P(u0 + w / 2, w + a2 + STAND_MM);
    } else {
      landings.push(rect(a1, a1 + L, 0, 2 * w));
      const u0 = a1 - a2;
      flights.push({
        risers: n2,
        treads: n2 - 1,
        polygon: rect(u0, a1, w, 2 * w),
        riser_lines: Array.from({ length: n2 }, (_, k) => [P(a1 - k * g, w), P(a1 - k * g, 2 * w)]),
      });
      footprint =
        u0 > 0
          ? [P(0, 0), P(a1 + L, 0), P(a1 + L, 2 * w), P(u0, 2 * w), P(u0, w), P(0, w)]
          : rect(0, a1 + L, 0, 2 * w);
      walking = [P(0, w / 2), P(a1 + L / 2, w / 2), P(a1 + L / 2, 1.5 * w), P(u0, 1.5 * w)];
      head = P(u0 - STAND_MM, 1.5 * w);
    }
  }
  const tip = walking[walking.length - 1]!;
  const prev = walking[walking.length - 2]!;
  const len = Math.hypot(tip.x - prev.x, tip.y - prev.y) || 1;
  const ux = (tip.x - prev.x) / len;
  const uy = (tip.y - prev.y) / len;
  const s = Math.min(250, w / 3);
  const arrow = {
    tip,
    left: { x: tip.x - ux * s - uy * s * 0.6, y: tip.y - uy * s + ux * s * 0.6 },
    right: { x: tip.x - ux * s + uy * s * 0.6, y: tip.y - uy * s - ux * s * 0.6 },
  };
  const first = flights[0]!;
  const c = (first.treads * g) / 2;
  const cut: [Point, Point] = [P(c - w / 4, 0), P(c + w / 4, w)];
  return {
    stair_id: stair.id,
    rise_mm: rise,
    riser_height_mm: rise === null ? null : rise / R,
    flights,
    landings,
    footprint,
    footprint_area_mm2: Math.abs(ringArea(footprint)),
    walking_line: walking,
    arrow,
    cut,
    foot: P(-STAND_MM, w / 2),
    head,
    landing_mm: landing,
  };
}

/** The smallest riser count whose riser height is at most `maxRiser` (at least 2). */
export function suggestRiserCount(
  riseMm: number,
  maxRiser: number = STAIR_RULES.riser_max.value,
): number {
  if (!(riseMm > 0) || !(maxRiser > 0)) return STAIR_LIMITS.risers[0];
  return Math.max(STAIR_LIMITS.risers[0], Math.ceil(riseMm / maxRiser - 1e-9));
}

// ---------------------------------------------------------------------------------------------
// Commands.

export type StairCommand =
  | {
      type: 'add_stair';
      from_level_id: string;
      /** Default: the next level above `from_level_id`. */
      to_level_id?: string;
      kind?: PlanStairKind;
      x_mm: number;
      y_mm: number;
      rotation_deg?: 0 | 90 | 180 | 270;
      width_mm: number;
      going_mm: number;
      /** Default: `suggestRiserCount(rise)`. */
      risers?: number;
      landing_mm?: number | null;
      turn?: 'left' | 'right' | null;
      source?: PlanSource;
      id?: string;
    }
  | {
      type: 'update_stair';
      id: string;
      patch: {
        kind?: PlanStairKind;
        width_mm?: number;
        going_mm?: number;
        risers?: number;
        landing_mm?: number | null;
        turn?: 'left' | 'right' | null;
        to_level_id?: string;
      };
    }
  | { type: 'move_stair'; id: string; x_mm: number; y_mm: number }
  | { type: 'rotate_stair'; id: string; rotation_deg: 0 | 90 | 180 | 270 }
  | { type: 'remove_stair'; id: string };

const r = Math.round;

function inRange(label: string, v: number, [lo, hi]: readonly [number, number], unit = 'mm') {
  if (!Number.isFinite(v) || v < lo || v > hi)
    throw new PlanCommandError(
      `${label} must be ${lo.toLocaleString('en-IN')} to ${hi.toLocaleString('en-IN')}${unit ? ` ${unit}` : ''}.`,
    );
}

/** The level directly above `levelId` by elevation, or null. */
export function levelAbove(plan: Pick<PlanScene, 'levels'>, levelId: string): PlanLevel | null {
  const here = plan.levels.find((l) => l.id === levelId);
  if (!here) return null;
  let best: PlanLevel | null = null;
  for (const l of plan.levels)
    if (
      l.elevation.value_mm > here.elevation.value_mm &&
      (!best || l.elevation.value_mm < best.elevation.value_mm)
    )
      best = l;
  return best;
}

function needStair(plan: PlanScene, id: string): PlanStair {
  const s = plan.stairs.find((x) => x.id === id);
  if (!s) throw new PlanCommandError(`No stair ${id}.`);
  return s;
}

/** Checks a stair against the command bounds and sets `riser_mm` from the levels. */
function settle(plan: PlanScene, s: PlanStair): PlanStair {
  if (s.kind === 'spiral') throw new PlanCommandError('Spiral stairs are not drawn yet.');
  if (s.from_level_id === s.to_level_id)
    throw new PlanCommandError('A stair cannot connect a floor to itself.');
  const rise = stairRise(s, plan.levels);
  if (rise === null) throw new PlanCommandError('A stair needs both of its floors.');
  if (rise <= 0) throw new PlanCommandError('A stair must go up to a higher floor.');
  inRange('Stair width', s.width.value_mm, STAIR_LIMITS.width_mm);
  inRange('The going', s.tread_mm, STAIR_LIMITS.going_mm);
  inRange('The number of risers', s.risers, STAIR_LIMITS.risers, '');
  if (!Number.isInteger(s.risers)) throw new PlanCommandError('Risers must be a whole number.');
  if (s.landing_mm) inRange('The landing depth', s.landing_mm.value_mm, STAIR_LIMITS.landing_mm);
  const riser = rise / s.risers;
  const [lo, hi] = STAIR_LIMITS.riser_mm;
  if (riser < lo || riser > hi)
    throw new PlanCommandError(
      `${s.risers} risers over ${r(rise).toLocaleString('en-IN')} mm gives risers of ${r(riser)} mm; choose a count that gives ${lo} to ${hi} mm (${suggestRiserCount(rise)} keeps them within ${STAIR_RULES.riser_max.value} mm).`,
    );
  const treads = s.kind === 'straight' ? s.risers - 1 : s.risers - 2;
  return {
    ...s,
    riser_mm: r(riser),
    run: { value_mm: Math.max(1, treads * s.tread_mm), provenance: s.run.provenance },
  };
}

/** The stair opening outline (whole millimetres) for a stair: its footprint (D-DS-135). */
export function stairOpeningOutline(
  plan: PlanScene,
  s: PlanStair,
): { x_mm: number; y_mm: number }[] {
  return stairGeometry(s, plan.levels).footprint.map((p) => ({ x_mm: r(p.x), y_mm: r(p.y) }));
}

/** Creates or updates the stair's linked opening on the level it reaches (sub-task 5). */
export function syncStairVoid(plan: PlanScene, stairId: string): PlanScene {
  const s = needStair(plan, stairId);
  const outline = stairOpeningOutline(plan, s);
  const existing = plan.voids.find((v) => v.stair_id === s.id);
  if (existing) {
    return {
      ...plan,
      voids: plan.voids.map((v) =>
        v.id === existing.id
          ? { ...v, level_id: s.to_level_id, outline, provenance: s.width.provenance }
          : v,
      ),
    };
  }
  const v: PlanVoid = {
    id: nextPlanId(plan, 'void'),
    level_id: s.to_level_id,
    kind: 'stair_well',
    outline,
    stair_id: s.id,
    provenance: s.width.provenance,
  };
  return { ...plan, voids: [...plan.voids, v] };
}

export function applyStairCommand(plan: PlanScene, c: StairCommand): PlanScene {
  switch (c.type) {
    case 'add_stair': {
      if (plan.levels.length < 2) throw new PlanCommandError('Add a second floor first.');
      if (!plan.levels.some((l) => l.id === c.from_level_id))
        throw new PlanCommandError(`No level ${c.from_level_id}.`);
      const to = c.to_level_id
        ? plan.levels.find((l) => l.id === c.to_level_id)
        : levelAbove(plan, c.from_level_id);
      const fromName = plan.levels.find((l) => l.id === c.from_level_id)!.name;
      if (!to) throw new PlanCommandError(`The ${fromName}'s stair needs a floor above it.`);
      if (plan.stairs.length >= 12) throw new PlanCommandError('A plan can hold up to 12 stairs.');
      const source = c.source === 'site_verified' ? 'user' : (c.source ?? 'user');
      const rise = stairRise({ from_level_id: c.from_level_id, to_level_id: to.id }, plan.levels);
      const risers = c.risers ?? suggestRiserCount(rise ?? 0);
      const stair: PlanStair = {
        id: c.id ?? nextPlanId(plan, 'stair'),
        from_level_id: c.from_level_id,
        to_level_id: to.id,
        kind: c.kind ?? 'straight',
        x_mm: r(c.x_mm),
        y_mm: r(c.y_mm),
        rotation_deg: c.rotation_deg ?? 0,
        width: planLength(c.width_mm, source),
        run: planLength(1, source),
        risers,
        riser_mm: 150,
        tread_mm: r(c.going_mm),
        landing_mm:
          c.landing_mm === undefined || c.landing_mm === null
            ? null
            : planLength(c.landing_mm, source),
        turn: c.turn ?? null,
      };
      const settled = settle(plan, stair);
      const run = planLength(settled.run.value_mm, source);
      return syncStairVoid({ ...plan, stairs: [...plan.stairs, { ...settled, run }] }, stair.id);
    }
    case 'update_stair': {
      const s = needStair(plan, c.id);
      const p = c.patch;
      const next: PlanStair = {
        ...s,
        ...(p.kind ? { kind: p.kind } : {}),
        ...(p.to_level_id ? { to_level_id: p.to_level_id } : {}),
        ...(p.width_mm !== undefined
          ? {
              width: {
                value_mm: r(p.width_mm),
                provenance: provenance('user', r(p.width_mm)),
              },
            }
          : {}),
        ...(p.going_mm !== undefined
          ? { tread_mm: r(p.going_mm), run: { ...s.run, provenance: provenance('user', 1_000) } }
          : {}),
        ...(p.risers !== undefined ? { risers: p.risers } : {}),
        ...(p.landing_mm !== undefined
          ? { landing_mm: p.landing_mm === null ? null : planLength(p.landing_mm, 'user') }
          : {}),
        ...(p.turn !== undefined ? { turn: p.turn } : {}),
      };
      const settled = settle(plan, next);
      const fixed =
        p.going_mm !== undefined
          ? { ...settled, run: planLength(settled.run.value_mm, 'user') }
          : settled;
      return syncStairVoid(
        { ...plan, stairs: plan.stairs.map((x) => (x.id === s.id ? fixed : x)) },
        s.id,
      );
    }
    case 'move_stair': {
      needStair(plan, c.id);
      return syncStairVoid(
        {
          ...plan,
          stairs: plan.stairs.map((x) =>
            x.id === c.id ? { ...x, x_mm: r(c.x_mm), y_mm: r(c.y_mm) } : x,
          ),
        },
        c.id,
      );
    }
    case 'rotate_stair': {
      needStair(plan, c.id);
      if (![0, 90, 180, 270].includes(c.rotation_deg))
        throw new PlanCommandError('A stair turns in quarter turns: 0, 90, 180 or 270 degrees.');
      return syncStairVoid(
        {
          ...plan,
          stairs: plan.stairs.map((x) =>
            x.id === c.id ? { ...x, rotation_deg: c.rotation_deg } : x,
          ),
        },
        c.id,
      );
    }
    case 'remove_stair': {
      needStair(plan, c.id);
      return {
        ...plan,
        stairs: plan.stairs.filter((x) => x.id !== c.id),
        voids: plan.voids.filter((v) => v.stair_id !== c.id),
      };
    }
  }
}

/**
 * Re-sets every stair's `riser_mm` (and its opening) after level elevations changed. A stair
 * whose risers would leave the accepted range refuses the change (the caller's command fails).
 */
export function resettleStairs(plan: PlanScene): PlanScene {
  let next = plan;
  for (const s of plan.stairs) {
    const settled = settle(next, s);
    next = { ...next, stairs: next.stairs.map((x) => (x.id === s.id ? settled : x)) };
    next = syncStairVoid(next, s.id);
  }
  return next;
}

// ---------------------------------------------------------------------------------------------
// Checks.

const fmt = (v: number) => Math.round(v).toLocaleString('en-IN');
const REVIEW = 'Flag for professional review.';

/** The room (by id) whose closed area holds `p` on a level, or null; `inside` is true when any
 * closed area holds it, named or not. */
function roomAt(an: PlanAnalysis, p: Point): { room: string | null; inside: boolean } {
  let best: { area: number; index: number } | null = null;
  for (const f of an.faces)
    if (pointInFace(p, f) && (!best || f.area_mm2 < best.area))
      best = { area: f.area_mm2, index: f.index };
  if (!best) return { room: null, inside: false };
  return { room: an.roomOfFace.get(best.index) ?? null, inside: true };
}

export interface StairLink {
  stair_id: string;
  from_level_id: string;
  to_level_id: string;
  foot_room: string | null;
  head_room: string | null;
  foot_inside: boolean;
  head_inside: boolean;
}

/** Where each drawn stair starts and ends: the rooms holding its foot and head (for PL-GEO-04
 * and PL-STAIR-06). `analyses` is keyed by level id; missing ones are computed. */
export function stairLinks(
  plan: PlanScene,
  analyses = new Map<string, PlanAnalysis>(),
): StairLink[] {
  const an = (id: string) => {
    let a = analyses.get(id);
    if (!a) {
      a = analysePlan(plan, id);
      analyses.set(id, a);
    }
    return a;
  };
  const out: StairLink[] = [];
  for (const s of plan.stairs) {
    if (s.kind === 'spiral') continue;
    if (!plan.levels.some((l) => l.id === s.from_level_id)) continue;
    if (!plan.levels.some((l) => l.id === s.to_level_id)) continue;
    const g = stairGeometry(s, plan.levels);
    const foot = roomAt(an(s.from_level_id), g.foot);
    const head = roomAt(an(s.to_level_id), g.head);
    out.push({
      stair_id: s.id,
      from_level_id: s.from_level_id,
      to_level_id: s.to_level_id,
      foot_room: foot.room,
      head_room: head.room,
      foot_inside: foot.inside,
      head_inside: head.inside,
    });
  }
  return out;
}

/**
 * PL-STAIR-01 to 05 (warnings with a cited source or the assumption label), PL-STAIR-06 (error:
 * foot or head not in a closed area), PL-STAIR-07 (info: a spiral stair is not drawn or checked)
 * and PL-VOID-01 (error: no opening above, or one smaller than the stair). Every finding names the
 * stair's lower level in `level_id`, except PL-VOID-01, which names the level the opening is on.
 */
export function stairFindings(plan: PlanScene, links: StairLink[]): PlanFinding[] {
  const out: PlanFinding[] = [];
  const name = (id: string) => plan.levels.find((l) => l.id === id)?.name ?? 'its floor';
  for (const s of plan.stairs) {
    const lvl = s.from_level_id;
    if (s.kind === 'spiral') {
      out.push({
        rule_id: 'PL-STAIR-07',
        severity: 'info',
        basis: 'geometric',
        message: 'Spiral stairs are not drawn or checked yet.',
        element_ids: [s.id],
        source: null,
        level_id: lvl,
      });
      continue;
    }
    const g = stairGeometry(s, plan.levels);
    const warn = (rule: StairRule, message: string) =>
      out.push({
        rule_id: rule.id,
        severity: 'warning',
        basis: rule.basis,
        message: `${message} ${REVIEW}`,
        element_ids: [s.id],
        source: rule.source,
        level_id: lvl,
      });
    const R = STAIR_RULES;
    if (g.riser_height_mm !== null && g.riser_height_mm > R.riser_max.value)
      warn(
        R.riser_max,
        `Risers are about ${fmt(g.riser_height_mm)} mm high, over ${R.riser_max.value} mm. Add risers to lower them.`,
      );
    if (s.tread_mm < R.going_min.value)
      warn(R.going_min, `The going is ${fmt(s.tread_mm)} mm, under ${R.going_min.value} mm.`);
    if (s.width.value_mm < R.width_min.value)
      warn(
        R.width_min,
        `The stair is ${fmt(s.width.value_mm)} mm wide, under ${fmt(R.width_min.value)} mm for a home (750 mm may apply to row housing of up to two storeys).`,
      );
    if (g.landing_mm !== null && g.landing_mm < s.width.value_mm)
      warn(
        R.landing_min,
        `The landing is ${fmt(g.landing_mm)} mm deep, less than the stair's ${fmt(s.width.value_mm)} mm width.`,
      );
    const most = Math.max(...g.flights.map((f) => f.risers));
    if (most > R.risers_per_flight_max.value)
      warn(
        R.risers_per_flight_max,
        `One flight has ${most} risers, over ${R.risers_per_flight_max.value}. ${s.kind === 'straight' ? 'Use a stair with a landing.' : 'Add a landing or lower the floor height.'}`,
      );
    const link = links.find((l) => l.stair_id === s.id);
    if (link && (!link.foot_inside || !link.head_inside)) {
      out.push({
        rule_id: 'PL-STAIR-06',
        severity: 'error',
        basis: 'geometric',
        message: !link.foot_inside
          ? `The stair's foot is not inside a closed room on the ${name(s.from_level_id)}.`
          : `The stair's head is not inside a closed room on the ${name(s.to_level_id)}.`,
        element_ids: [s.id],
        source: null,
        level_id: !link.foot_inside ? s.from_level_id : s.to_level_id,
      });
    }
    // PL-VOID-01: the opening above covers the stair's footprint (1 mm² per mm of outline slack).
    const v = plan.voids.find((x) => x.stair_id === s.id && x.level_id === s.to_level_id);
    const poly = v?.outline.map((p) => ({ x: p.x_mm, y: p.y_mm })) ?? null;
    const perimeter = g.footprint.reduce((acc, p, i) => {
      const q = g.footprint[(i + 1) % g.footprint.length]!;
      return acc + Math.hypot(q.x - p.x, q.y - p.y);
    }, 0);
    const covered = poly ? polygonOverlapArea(poly, g.footprint) : 0;
    if (!poly || covered < g.footprint_area_mm2 - perimeter) {
      out.push({
        rule_id: 'PL-VOID-01',
        severity: 'error',
        basis: 'geometric',
        message: poly
          ? `The opening in the ${name(s.to_level_id)} is smaller than the stair below it.`
          : `The stair has no opening in the ${name(s.to_level_id)} floor.`,
        element_ids: v ? [s.id, v.id] : [s.id],
        source: null,
        level_id: s.to_level_id,
      });
    }
  }
  return out;
}

/** Stair quantity lines for one level (counts and footprint area only; no rates). */
export function stairsStartingOn(plan: PlanScene, levelId: string): PlanStair[] {
  return plan.stairs.filter((s) => s.from_level_id === levelId && s.kind !== 'spiral');
}

/** One block of a stair in 3D: a tread or landing outline extruded from the floor (z0 0) to its
 * walking surface (DS-015 sub-task 17; simple solids, not a structural model). */
export interface StairSolid {
  stair_id: string;
  kind: 'tread' | 'landing';
  polygon: Point[];
  z0: number;
  z1: number;
}

/** The stair's treads and landings as solids, heights from its lower level's floor. */
export function stairSolids(stair: PlanStair, levels: readonly PlanLevel[]): StairSolid[] {
  if (stair.kind === 'spiral') return [];
  const g = stairGeometry(stair, levels);
  const h = g.riser_height_mm ?? stair.riser_mm;
  const out: StairSolid[] = [];
  let below = 0;
  g.flights.forEach((f, i) => {
    for (let k = 0; k < f.treads; k++) {
      const [a, b] = f.riser_lines[k]!;
      const [c, d] = f.riser_lines[k + 1]!;
      out.push({
        stair_id: stair.id,
        kind: 'tread',
        polygon: [a, b, d, c],
        z0: 0,
        z1: (below + k + 1) * h,
      });
    }
    below += f.risers;
    const landing = g.landings[i];
    if (landing)
      out.push({ stair_id: stair.id, kind: 'landing', polygon: landing, z0: 0, z1: below * h });
  });
  return out;
}
