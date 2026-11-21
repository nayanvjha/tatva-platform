import { PlanBrief as PlanBriefSchema } from '@tatva/contracts';
import type { Facing, PlanBrief, PlanFloorBrief, PlanSite } from '@tatva/contracts';
import { DEFAULT_BRIEF } from '../language';
import { provenance } from '../model';
import {
  buildableEnvelope,
  makeSite,
  nationalRuleSet,
  rectSite,
  resolveSiteRules,
  siteArea,
} from '../site';
import { generatePlansMultiFloor, generatePlansV2, singleFloorBrief } from '../generate-v2';
import { checkBriefOnSite } from '../site-checks';
import { generateHome } from '../generate-home';
import { engineFindings } from '../hard-checks';
import { validatePlan } from '../validate';
import { lPlot, trapezoid } from './fixtures';
import type { CannotFitCause } from '../cannot-fit';
import { hardFindingsOf } from './regression-expect';

/**
 * The plan generator regression set (BF-041, `15` section 2): Indian plot and family cases, each
 * with what must happen written as data. Every plot size, setback and road width here is a test
 * input chosen to cover common Indian plot shapes (a Tatva assumption), not a market statistic
 * and not a local rule. Sizes are typed in feet, as a person would say them, and converted to
 * millimetres in code. All plots use the national guidance rule set; the setbacks by plot size
 * are a Tatva assumption, not a by-law.
 */

export const REGRESSION_SET = 'plan-regression-v1';
export const REGRESSION_LABEL =
  'synthetic plots and families: test inputs, not market statistics and not local rules';

export type RegressionGroup =
  | 'small'
  | 'medium'
  | 'large'
  | 'narrow'
  | 'wide'
  | 'irregular'
  | 'room_sets'
  | 'typology'
  | 'floors'
  | 'five_bedrooms'
  | 'vastu'
  | 'impossible'
  // BF-044
  | 'parking'
  | 'elders'
  | 'attached_baths';

export const REGRESSION_GROUPS: readonly RegressionGroup[] = [
  'small',
  'medium',
  'large',
  'narrow',
  'wide',
  'irregular',
  'room_sets',
  'typology',
  'floors',
  'five_bedrooms',
  'vastu',
  'impossible',
  'parking',
  'elders',
  'attached_baths',
];

/** Vastu as the person chose it. BF-192: `practical` sets `vastu_mode: 'practical'` on the brief;
 * `follow` is `vastu: true` alone. */
export type VastuMode = 'follow' | 'practical' | 'off';

export type RegressionExpect =
  /** At least `min` options, and every option has zero hard findings. */
  | { kind: 'options'; min: 1 }
  /** No options; the refusal names this cause. */
  | { kind: 'cannot_fit'; cause: CannotFitCause }
  /** The input cannot be expressed today; `refusal` is the contract's words, asserted. */
  | { kind: 'not_supported'; reason: string; refusal: string };

/** How a case fails today, recorded so a silent fix or a new failure both show up. */
export type RecordedFailure =
  /** Options are shown, and these hard rules are found in them (distinct rule ids, sorted). */
  | { kind: 'hard_findings'; rules: string[] }
  /** The engine refuses (with this cause, or null when the words name none). */
  | { kind: 'refused'; cause: CannotFitCause | null }
  /** The contract refuses the input. */
  | { kind: 'not_supported' };

export type FixingPrompt = 'BF-192';

export interface KnownGap {
  fixed_by: FixingPrompt;
  note: string;
  fails_as: RecordedFailure;
}

export interface RegressionInputs {
  /** The plot in feet as a person says it, with metres in brackets. */
  plot: string;
  shape: 'rectangle' | 'l_shape' | 'trapezoid' | 'cut_corner';
  road: Facing;
  rooms: string;
  floors: number;
  vastu_mode: VastuMode;
}

export interface RegressionCase {
  id: string;
  group: RegressionGroup;
  /** Extra groups the case also covers (`orientation`, `pooja`, `study`, `elders`, `parking`, ...). */
  tags: string[];
  description: string;
  inputs: RegressionInputs;
  brief: PlanBrief;
  site: PlanSite;
  /** Fields the contract cannot hold today, tried on top of `brief` (not_supported cases only). */
  attempt?: Record<string, unknown>;
  engine_path: 'v2' | 'multifloor';
  expect: RegressionExpect;
  known_gap?: KnownGap;
}

// ---------------------------------------------------------------------------------------------
// Inputs in feet

/** Feet to millimetres, on the 50 mm grid the engine uses. */
export const ftToMm = (ft: number) => Math.round((ft * 304.8) / 50) * 50;
const m = (mm: number) => (mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const plotWords = (w: number, d: number) => `${w} x ${d} ft (${m(ftToMm(w))} x ${m(ftToMm(d))} m)`;

/** Road widths and setbacks: Tatva assumptions for the test, not a by-law. */
const ROAD_MM = ftToMm(30);
function setbacksFor(areaM2: number) {
  if (areaM2 <= 150) return { front: 1_500, rear: 1_000, side: 0 };
  if (areaM2 <= 300) return { front: 3_000, rear: 1_500, side: 1_000 };
  return { front: 4_500, rear: 2_000, side: 1_500 };
}
const SETBACK_WORDS = 'national guidance; setbacks by plot size are a Tatva assumption';

const SIDES: readonly Facing[] = ['north', 'east', 'south', 'west'];

function onRoad(
  site: PlanSite,
  edge: number,
  setbacks?: { front: number; rear: number; side: number },
): PlanSite {
  return {
    ...site,
    road_edges: [
      {
        edge_index: edge,
        road_width_mm: { value_mm: ROAD_MM, provenance: provenance('user', ROAD_MM) },
      },
    ],
    entrance_edge: edge,
    rule_set: nationalRuleSet(setbacks ?? setbacksFor(siteArea(site) / 1_000_000)),
  };
}

const rectFt = (w: number, d: number) => rectSite(ftToMm(w), ftToMm(d), 'user');
/** A plot with its back right corner cut on the diagonal by `c` feet each way. */
const cutCornerFt = (w: number, d: number, c: number) =>
  makeSite(
    [
      [0, 0],
      [ftToMm(w), 0],
      [ftToMm(w), ftToMm(d - c)],
      [ftToMm(w - c), ftToMm(d)],
      [0, ftToMm(d)],
    ].map(([x, y]) => ({ x_mm: x!, y_mm: y! })),
    'user',
  );

interface Rooms {
  bedrooms: number;
  bathrooms: number;
  extras?: PlanBrief['extras'];
  priorities?: PlanBrief['priorities'];
}
const BHK: Record<number, Rooms> = {
  1: { bedrooms: 1, bathrooms: 1 },
  2: { bedrooms: 2, bathrooms: 2 },
  3: { bedrooms: 3, bathrooms: 2 },
  4: { bedrooms: 4, bathrooms: 3 },
};
const roomWords = (r: Rooms) =>
  [
    `${r.bedrooms}BHK, ${r.bathrooms} bath${r.bathrooms === 1 ? '' : 's'}`,
    ...(r.extras ?? []),
    ...(r.priorities ?? []).map((p) => `${p.replace(/_/g, ' ')} at home`),
  ].join(', ');

/** As the wizard and the benchmark's `add()` do: with a rectangular buildable area, the outer
 * size is pre-filled with the largest that fits. */
function prefill(b: PlanBrief, site: PlanSite): PlanBrief {
  const c = checkBriefOnSite(b, site);
  return c.ok && c.outer
    ? { ...b, plot_width_mm: c.outer.width_mm, plot_depth_mm: c.outer.depth_mm }
    : b;
}

function singleBrief(
  site: PlanSite,
  r: Rooms,
  facing: Facing,
  vastu: boolean,
  more: Partial<PlanBrief> = {},
): PlanBrief {
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  return prefill(
    {
      ...DEFAULT_BRIEF,
      home: 'independent_house',
      plot_width_mm: Math.min(60_000, Math.max(...xs)),
      plot_depth_mm: Math.min(60_000, Math.max(...ys)),
      bedrooms: r.bedrooms,
      bathrooms: r.bathrooms,
      extras: r.extras ?? [],
      priorities: r.priorities ?? [],
      facing,
      vastu,
      ...more,
    },
    site,
  );
}

const floor = (
  bedrooms: number,
  bathrooms: number,
  kitchen: PlanFloorBrief['kitchen'],
  extras: PlanFloorBrief['extras'] = [],
): PlanFloorBrief => ({ bedrooms, bathrooms, kitchen, extras });

function floorsBrief(
  site: PlanSite,
  floors: PlanFloorBrief[],
  facing: Facing,
  more: Partial<PlanBrief> = {},
): PlanBrief {
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  const sum = (k: 'bedrooms' | 'bathrooms') =>
    Math.max(
      1,
      Math.min(
        4,
        floors.reduce((s, f) => s + f[k], 0),
      ),
    );
  return {
    ...DEFAULT_BRIEF,
    home: 'independent_house',
    plot_width_mm: Math.min(60_000, Math.max(...xs)),
    plot_depth_mm: Math.min(60_000, Math.max(...ys)),
    bedrooms: sum('bedrooms'),
    bathrooms: sum('bathrooms'),
    facing,
    floors,
    ...more,
  };
}

/**
 * The cause a site refusal must give, worked out from the numbers (never guessed): the smaller of
 * the buildable area after setbacks and the coverage limit decides between `too_small` and
 * `rule_cap`.
 */
export function expectedSiteCause(site: PlanSite): 'too_small' | 'rule_cap' {
  const r = resolveSiteRules(site);
  const env = buildableEnvelope(site, r);
  if (!env.ok) return 'too_small';
  const cov = r.ground_coverage_pct
    ? (r.ground_coverage_pct.value / 100) * siteArea(site)
    : Infinity;
  const far = r.far ? r.far.value * siteArea(site) : Infinity;
  return Math.min(cov, far) < env.area_mm2 ? 'rule_cap' : 'too_small';
}

/** The contract's words for an input it refuses (the first issue), or null when it accepts it. */
export function contractRefusal(input: unknown): string | null {
  const p = PlanBriefSchema.safeParse(input);
  if (p.success) return null;
  const i = p.error.issues[0]!;
  return `${i.path.join('.') || '(brief)'}: ${i.message}`;
}

// ---------------------------------------------------------------------------------------------
// The cases

const OPTIONS: RegressionExpect = { kind: 'options', min: 1 };

/**
 * Cases the area screening refuses with calculated numbers (the rooms at their minimum sizes need
 * more than the buildable area or the coverage limit allows; the numbers are in the refusal). For
 * these the right answer is no options with that cause, so it is the expectation. Measured on
 * 14 Nov 2026 and checked against the numbers in each refusal (`records/BF-041.md`).
 */
const SCREENED: Record<string, CannotFitCause> = {
  'small-20x30-north': 'rule_cap',
  'small-20x30-east': 'too_small',
  'small-20x30-south': 'rule_cap',
  'small-20x30-west': 'too_small',
  'small-20x40-north': 'rule_cap',
  'small-20x40-east': 'rule_cap',
  'small-20x40-south': 'rule_cap',
  'small-20x40-west': 'rule_cap',
  'small-25x30-north': 'rule_cap',
  'small-25x30-east': 'rule_cap',
  'small-25x30-south': 'rule_cap',
  'small-25x30-west': 'rule_cap',
  'narrow-15x50-north': 'rule_cap',
  'narrow-15x50-east': 'too_small',
  'narrow-15x50-south': 'rule_cap',
  'narrow-15x50-west': 'too_small',
  'narrow-18x60-east': 'rule_cap',
  'narrow-18x60-west': 'rule_cap',
  'rooms-3bhk-study': 'rule_cap',
  'rooms-4bhk-plain': 'rule_cap',
  'rooms-4bhk-pooja': 'rule_cap',
  'rooms-4bhk-study': 'rule_cap',
  'rooms-4bhk-elders': 'rule_cap',
};

/**
 * BF-043 (D-BF-0437): cases that expected options and now return no option. Room minimums became
 * hard (D-BF-0431) and the search was widened first (a wall allowance in the search and
 * `KEEP_HARD` tries); these still have no layout with zero hard findings, so each returns a
 * CannotFit with its calculated cause, and the expectation follows. Most have the road on the
 * long side: the house can be about 6 m deep from the entrance, and the layouts need about 8.8 m
 * (`frame_depth_mm` and `min_depth_mm` in the numbers), which BF-041 recorded as "refused with no
 * cause".
 */
const REFUSED_AFTER_HARD: Record<string, CannotFitCause> = {
  'medium-30x40-east': 'too_narrow',
  'medium-30x40-west': 'too_narrow',
  'medium-30x50-east': 'too_narrow',
  'medium-30x50-west': 'too_narrow',
  'medium-35x50-east': 'too_narrow',
  'medium-35x50-west': 'too_narrow',
  'narrow-18x60-north': 'too_narrow',
  'narrow-18x60-south': 'too_narrow',
  'narrow-20x70-east': 'too_narrow',
  'narrow-20x70-west': 'too_narrow',
  'wide-50x30-north': 'too_narrow',
  'wide-50x30-south': 'too_narrow',
  'wide-60x35-north': 'too_narrow',
  'wide-60x35-south': 'too_narrow',
  'rooms-2bhk-study': 'too_small',
  'rooms-3bhk-pooja': 'too_small',
  'floors-30x50-g-east': 'too_narrow',
  'floors-30x50-g1-east': 'stair_no_space',
  'floors-30x50-g2-east': 'stair_no_space',
  // BF-192 (D-BF-1924): follow and practical now sample the same layouts as off (the seed leaves
  // the Vastu switch out), so each orientation's three modes agree: north now has options in every
  // mode, south now refuses in every mode, as off already did.
  'vastu-30x40-south-follow': 'too_small',
  'vastu-30x40-south-practical': 'too_small',
  'vastu-30x40-east-follow': 'too_narrow',
  'vastu-30x40-east-practical': 'too_narrow',
  'vastu-30x40-east-off': 'too_narrow',
  'vastu-30x40-south-off': 'too_small',
  'vastu-30x40-west-follow': 'too_narrow',
  'vastu-30x40-west-practical': 'too_narrow',
  'vastu-30x40-west-off': 'too_narrow',
};

/**
 * BF-044 (D-BF-0441, D-BF-0442): parking, elders and attached-bath cases measured on 14 Nov 2026
 * that return a CannotFit with a calculated cause. The car porch counts in the ground coverage
 * (conservative, D-BF-0441), so on 30 x 40 and 30 x 50 ft plots (65 per cent coverage) most briefs
 * with a porch go over the limit (`rule_cap`) or leave a room under its minimum (`too_small`);
 * `rooms-3bhk-elders` had options before BF-044 and now needs a common bathroom beside the elders'
 * bedroom, which this plot cannot give with every room at its minimum. Numbers are in each refusal.
 */
const BF044_MEASURED: Record<string, CannotFitCause> = {
  'rooms-3bhk-elders': 'too_small',
  'rooms-2bhk-parking': 'too_small',
  'rooms-3bhk-parking': 'rule_cap',
  'parking-1car-30x40-north': 'rule_cap',
  'parking-2car-30x40-north': 'rule_cap',
  'parking-1car-30x50-north': 'too_small',
  'parking-2car-30x50-north': 'rule_cap',
  'parking-1car-30x50-east': 'rule_cap',
  'parking-2car-30x50-east': 'rule_cap',
  'parking-1car-30x50-south': 'too_small',
  'parking-2car-30x50-south': 'rule_cap',
  'parking-1car-30x50-west': 'rule_cap',
  'parking-2car-30x50-west': 'rule_cap',
};

const GAP_NOTES: Record<string, string> = {};

/** Recorded failures measured on 14 Nov 2026 (see `records/BF-041.md`): case, fixing prompt, how
 * it fails today (`hard:` rule ids, `refused:` cause or empty, `not_supported`). BF-042 cleared
 * every plot limit finding, BF-043 every room minimum and uncaused refusal, and BF-044 the
 * parking gaps, so none remain. */
const GAPS: [string, FixingPrompt, string][] = [];

function gapOf(fixed_by: FixingPrompt, fails: string): KnownGap {
  const [kind, rest = ''] = fails.split(':') as [string, string?];
  const fails_as: RecordedFailure =
    kind === 'hard'
      ? { kind: 'hard_findings', rules: rest.split(',') }
      : kind === 'refused'
        ? { kind: 'refused', cause: (rest || null) as CannotFitCause | null }
        : { kind: 'not_supported' };
  const note =
    GAP_NOTES[`${fixed_by}:${fails}`] ??
    GAP_NOTES[`${fixed_by}:${kind}`] ??
    `Fails today as ${fails}.`;
  return { fixed_by, note, fails_as };
}

const KNOWN: Record<string, KnownGap> = Object.fromEntries(
  GAPS.map(([id, by, fails]) => [id, gapOf(by, fails)]),
);

export function regressionCases(): RegressionCase[] {
  const out: RegressionCase[] = [];
  const add = (c: Omit<RegressionCase, 'known_gap'>) => {
    const screened = SCREENED[c.id] ?? REFUSED_AFTER_HARD[c.id] ?? BF044_MEASURED[c.id];
    const gap = KNOWN[c.id];
    const withExpect: RegressionCase = screened
      ? { ...c, expect: { kind: 'cannot_fit', cause: screened } }
      : c;
    out.push(gap ? { ...withExpect, known_gap: gap } : withExpect);
  };

  // Sizes, each with the road and entrance on each of the four sides (orientation).
  const sizes: { group: RegressionGroup; w: number; d: number; bhk: number }[] = [
    { group: 'small', w: 20, d: 30, bhk: 1 },
    { group: 'small', w: 20, d: 40, bhk: 1 },
    { group: 'small', w: 25, d: 30, bhk: 1 },
    { group: 'medium', w: 30, d: 40, bhk: 2 },
    { group: 'medium', w: 30, d: 50, bhk: 2 },
    { group: 'medium', w: 35, d: 50, bhk: 2 },
    { group: 'large', w: 40, d: 60, bhk: 3 },
    { group: 'large', w: 50, d: 80, bhk: 3 },
    { group: 'large', w: 60, d: 90, bhk: 3 },
    { group: 'narrow', w: 15, d: 50, bhk: 1 },
    { group: 'narrow', w: 18, d: 60, bhk: 1 },
    { group: 'narrow', w: 20, d: 70, bhk: 1 },
    { group: 'wide', w: 50, d: 30, bhk: 2 },
    { group: 'wide', w: 60, d: 35, bhk: 2 },
  ];
  for (const s of sizes)
    SIDES.forEach((side, edge) => {
      const site = onRoad(rectFt(s.w, s.d), edge);
      const r = BHK[s.bhk]!;
      add({
        id: `${s.group}-${s.w}x${s.d}-${side}`,
        group: s.group,
        tags: ['orientation'],
        description: `${roomWords(r)} on a ${plotWords(s.w, s.d)} plot, road and entrance ${side}, facing ${side} (${SETBACK_WORDS})`,
        inputs: {
          plot: plotWords(s.w, s.d),
          shape: 'rectangle',
          road: side,
          rooms: roomWords(r),
          floors: 1,
          vastu_mode: 'off',
        },
        brief: singleBrief(site, r, side, false),
        site,
        engine_path: 'v2',
        expect: OPTIONS,
      });
    });

  // Irregular plots: L shape and trapezoid with the road on each side (single floor), a cut
  // corner, and the multi-floor refusal of a plot that is not a rectangle.
  const L = lPlot(ftToMm(40), ftToMm(55), ftToMm(15), ftToMm(20));
  const LSIDES: Record<Facing, number> = { north: 0, east: 1, south: 4, west: 5 };
  const T = trapezoid(ftToMm(35), ftToMm(50), ftToMm(8));
  const TSIDES: Record<Facing, number> = { north: 0, east: 1, south: 2, west: 3 };
  for (const side of SIDES) {
    const r = BHK[2]!;
    const ls = onRoad(L, LSIDES[side]);
    add({
      id: `irregular-l-${side}`,
      group: 'irregular',
      tags: ['orientation', 'l_shape'],
      description: `${roomWords(r)} on an L-shaped plot (40 x 55 ft less 15 x 20 ft at the back right), road ${side} (${SETBACK_WORDS})`,
      inputs: {
        plot: `${plotWords(40, 55)} less 15 x 20 ft`,
        shape: 'l_shape',
        road: side,
        rooms: roomWords(r),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(ls, r, side, false),
      site: ls,
      engine_path: 'v2',
      expect: OPTIONS,
    });
    const ts = onRoad(T, TSIDES[side]);
    add({
      id: `irregular-trap-${side}`,
      group: 'irregular',
      tags: ['orientation', 'trapezoid'],
      description: `${roomWords(r)} on a trapezoid plot (35 x 50 ft, right side splayed out 8 ft at the back), road ${side} (${SETBACK_WORDS})`,
      inputs: {
        plot: `${plotWords(35, 50)}, splayed 8 ft`,
        shape: 'trapezoid',
        road: side,
        rooms: roomWords(r),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(ts, r, side, false),
      site: ts,
      engine_path: 'v2',
      expect: OPTIONS,
    });
  }
  {
    const r = BHK[2]!;
    const cs = onRoad(cutCornerFt(35, 50, 10), 0);
    add({
      id: 'irregular-cut-corner-north',
      group: 'irregular',
      tags: ['cut_corner'],
      description: `${roomWords(r)} on a 35 x 50 ft plot with the back right corner cut 10 ft each way, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: `${plotWords(35, 50)}, corner cut 10 ft`,
        shape: 'cut_corner',
        road: 'north',
        rooms: roomWords(r),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(cs, r, 'north', false),
      site: cs,
      engine_path: 'v2',
      expect: OPTIONS,
    });
    const ls = onRoad(L, 0);
    add({
      id: 'irregular-l-g1',
      group: 'irregular',
      tags: ['l_shape', 'floors'],
      // EC-014 (D-EC-1402): floors now stack on the largest rectangle inside the L; on this plot
      // that rectangle is a little too small for the ground floor's rooms, which is said.
      description: `G+1 (2BHK below, 2 bedrooms above) on the L-shaped plot: the largest rectangle inside it is too small (${SETBACK_WORDS})`,
      inputs: {
        plot: `${plotWords(40, 55)} less 15 x 20 ft`,
        shape: 'l_shape',
        road: 'north',
        rooms: 'G+1: 2BHK below, 2 bedrooms above',
        floors: 2,
        vastu_mode: 'off',
      },
      brief: floorsBrief(ls, [floor(2, 2, 'closed'), floor(2, 2, 'none')], 'north'),
      site: ls,
      engine_path: 'multifloor',
      expect: { kind: 'cannot_fit', cause: 'too_small' },
    });
    const ts = onRoad(T, 0);
    add({
      id: 'irregular-trap-g1',
      group: 'irregular',
      tags: ['trapezoid', 'floors'],
      // EC-014 (D-EC-1402): floors stack on the largest rectangle inside the splayed plot.
      description: `G+1 (2BHK below, 2 bedrooms above) on the trapezoid plot, on the largest rectangle inside it (${SETBACK_WORDS})`,
      inputs: {
        plot: `${plotWords(35, 50)}, splayed 8 ft`,
        shape: 'trapezoid',
        road: 'north',
        rooms: 'G+1: 2BHK below, 2 bedrooms above',
        floors: 2,
        vastu_mode: 'off',
      },
      brief: floorsBrief(ts, [floor(2, 2, 'closed'), floor(2, 2, 'none')], 'north'),
      site: ts,
      engine_path: 'multifloor',
      expect: OPTIONS,
    });
  }

  // Room sets on 30 x 50 ft, road north.
  const rs = onRoad(rectFt(30, 50), 0);
  for (const n of [1, 2, 3, 4]) {
    const base = BHK[n]!;
    const sets: { key: string; tags: string[]; r: Rooms }[] = [
      { key: 'plain', tags: [], r: base },
      { key: 'pooja', tags: ['pooja'], r: { ...base, extras: ['pooja'] } },
      { key: 'study', tags: ['study'], r: { ...base, extras: ['study'] } },
      { key: 'elders', tags: ['elders'], r: { ...base, priorities: ['elders'] } },
    ];
    for (const s of sets)
      add({
        id: `rooms-${n}bhk-${s.key}`,
        group: 'room_sets',
        tags: s.tags,
        description: `${roomWords(s.r)} on a ${plotWords(30, 50)} plot, road north (${SETBACK_WORDS})`,
        inputs: {
          plot: plotWords(30, 50),
          shape: 'rectangle',
          road: 'north',
          rooms: roomWords(s.r),
          floors: 1,
          vastu_mode: 'off',
        },
        brief: singleBrief(rs, s.r, 'north', false),
        site: rs,
        engine_path: 'v2',
        expect: OPTIONS,
      });
  }
  // BF-044: parking for one car on the same plot (the porch is part of the programme now).
  for (const n of [2, 3]) {
    const r = BHK[n]!;
    add({
      id: `rooms-${n}bhk-parking`,
      group: 'room_sets',
      tags: ['parking'],
      description: `${roomWords(r)} with parking for one car on a ${plotWords(30, 50)} plot, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(30, 50),
        shape: 'rectangle',
        road: 'north',
        rooms: `${roomWords(r)}, parking for one car`,
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(rs, r, 'north', false, { parking_cars: 1 }),
      site: rs,
      engine_path: 'v2',
      expect: OPTIONS,
    });
  }

  // BF-044: parking for one and two cars on 30 x 40, 30 x 50 (each orientation) and 40 x 60 ft.
  for (const [w, d, bhk, sides] of [
    [30, 40, 2, ['north']],
    [30, 50, 2, SIDES],
    [40, 60, 3, ['north']],
  ] as const)
    for (const side of sides)
      for (const cars of [1, 2] as const) {
        const site = onRoad(rectFt(w, d), SIDES.indexOf(side));
        const r = BHK[bhk]!;
        const words = `parking for ${cars} car${cars === 1 ? '' : 's'}`;
        add({
          id: `parking-${cars}car-${w}x${d}-${side}`,
          group: 'parking',
          tags: ['parking', ...(sides.length > 1 ? ['orientation'] : [])],
          description: `${roomWords(r)} with ${words} on a ${plotWords(w, d)} plot, road ${side} (${SETBACK_WORDS})`,
          inputs: {
            plot: plotWords(w, d),
            shape: 'rectangle',
            road: side,
            rooms: `${roomWords(r)}, ${words}`,
            floors: 1,
            vastu_mode: 'off',
          },
          brief: singleBrief(site, r, side, false, { parking_cars: cars }),
          site,
          engine_path: 'v2',
          expect: OPTIONS,
        });
      }

  // BF-044: elders at home on two floors (the elders' bedroom on the ground floor).
  for (const [w, d] of [
    [30, 50],
    [40, 60],
  ] as const) {
    const site = onRoad(rectFt(w, d), 0);
    add({
      id: `elders-g1-${w}x${d}`,
      group: 'elders',
      tags: ['elders', 'floors'],
      description: `G+1 with elders at home (2BHK below, 2 bedrooms above) on a ${plotWords(w, d)} plot, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(w, d),
        shape: 'rectangle',
        road: 'north',
        rooms: 'G+1: 2BHK below, 2 bedrooms above, elders at home',
        floors: 2,
        vastu_mode: 'off',
      },
      brief: floorsBrief(site, [floor(2, 2, 'closed'), floor(2, 2, 'none')], 'north', {
        priorities: ['elders'],
      }),
      site,
      engine_path: 'multifloor',
      expect: OPTIONS,
    });
  }
  {
    const site = onRoad(rectFt(40, 60), 0);
    add({
      id: 'elders-single-40x60',
      group: 'elders',
      tags: ['elders'],
      description: `3BHK with elders at home on one floor on a ${plotWords(40, 60)} plot, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(40, 60),
        shape: 'rectangle',
        road: 'north',
        rooms: `${roomWords({ ...BHK[3]!, priorities: ['elders'] })}`,
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(site, { ...BHK[3]!, priorities: ['elders'] }, 'north', false),
      site,
      engine_path: 'v2',
      expect: OPTIONS,
    });
  }

  // BF-044: attached bathrooms 0 to 3 on a 3BHK with 3 bathrooms (40 x 60 ft, road north).
  for (const n of [0, 1, 2, 3]) {
    const site = onRoad(rectFt(40, 60), 0);
    const r: Rooms = { bedrooms: 3, bathrooms: 3 };
    add({
      id: `attached-3bhk-${n}`,
      group: 'attached_baths',
      tags: ['attached_baths'],
      description: `3BHK, 3 baths, ${n} attached to bedrooms, on a ${plotWords(40, 60)} plot, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(40, 60),
        shape: 'rectangle',
        road: 'north',
        rooms: `${roomWords(r)}, ${n} attached`,
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(site, r, 'north', false, { attached_baths: n }),
      site,
      engine_path: 'v2',
      expect: OPTIONS,
    });
  }

  // Typology: a row house (no side setbacks: it shares its side walls) and a villa.
  {
    const rh = onRoad(rectFt(25, 60), 0, { front: 1_500, rear: 1_500, side: 0 });
    const r = BHK[2]!;
    add({
      id: 'typology-row-house',
      group: 'typology',
      tags: [],
      description: `Row house: ${roomWords(r)} on a ${plotWords(25, 60)} plot shared on both sides (side setbacks 0), road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(25, 60),
        shape: 'rectangle',
        road: 'north',
        rooms: roomWords(r),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(rh, r, 'north', false, { home: 'row_house' }),
      site: rh,
      engine_path: 'v2',
      expect: OPTIONS,
    });
    const vs = onRoad(rectFt(60, 90), 0, { front: 4_500, rear: 3_000, side: 2_000 });
    const v: Rooms = { bedrooms: 4, bathrooms: 4, extras: ['foyer', 'pooja', 'study', 'balcony'] };
    add({
      id: 'typology-villa',
      group: 'typology',
      tags: ['pooja', 'study'],
      description: `Villa: ${roomWords(v)} on a ${plotWords(60, 90)} plot with generous setbacks, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(60, 90),
        shape: 'rectangle',
        road: 'north',
        rooms: roomWords(v),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(vs, v, 'north', false, { home: 'villa' }),
      site: vs,
      engine_path: 'v2',
      expect: OPTIONS,
    });
  }

  // Floors: ground only, G+1, G+2 (and a duplex) on 30 x 50 and 40 x 60 ft, road north and east.
  for (const [w, d] of [
    [30, 50],
    [40, 60],
  ] as const)
    for (const side of ['north', 'east'] as const) {
      const site = onRoad(rectFt(w, d), SIDES.indexOf(side));
      const homes: {
        key: string;
        words: string;
        floors: PlanFloorBrief[];
        more?: Partial<PlanBrief>;
      }[] = [
        { key: 'g', words: 'Ground only: 2BHK', floors: [floor(2, 2, 'closed')] },
        {
          key: 'g1',
          words: 'G+1: 2BHK below, 2 bedrooms above',
          floors: [floor(2, 2, 'closed'), floor(2, 2, 'none')],
        },
        {
          key: 'g2',
          words: 'G+2: 2BHK below, 2 bedrooms on each floor above',
          floors: [floor(2, 2, 'closed'), floor(2, 2, 'none'), floor(2, 1, 'none')],
        },
      ];
      if (side === 'north')
        homes.push({
          key: 'duplex',
          words: 'Duplex: 1 bedroom below, 3 above',
          floors: [floor(1, 1, 'closed'), floor(3, 2, 'none')],
          more: { kind: 'duplex' },
        });
      for (const h of homes)
        add({
          id: `floors-${w}x${d}-${h.key}-${side}`,
          group: 'floors',
          tags: side === 'east' ? ['orientation'] : [],
          description: `${h.words} on a ${plotWords(w, d)} plot, road ${side} (${SETBACK_WORDS})`,
          inputs: {
            plot: plotWords(w, d),
            shape: 'rectangle',
            road: side,
            rooms: h.words,
            floors: h.floors.length,
            vastu_mode: 'off',
          },
          brief: floorsBrief(site, h.floors, side, h.more),
          site,
          // One floor in `floors` is read as the single-floor brief, as the API does (DS-021).
          engine_path: h.floors.length === 1 ? 'v2' : 'multifloor',
          expect: OPTIONS,
        });
    }

  // Five bedrooms: refused by the contract on one floor; allowed as 3 + 2 over two floors.
  {
    const site = onRoad(rectFt(40, 60), 0);
    const brief = singleBrief(site, BHK[4]!, 'north', false);
    add({
      id: 'five-bed-single',
      group: 'five_bedrooms',
      tags: [],
      description: `5 bedrooms on one floor on a ${plotWords(40, 60)} plot: the brief allows at most 4`,
      inputs: {
        plot: plotWords(40, 60),
        shape: 'rectangle',
        road: 'north',
        rooms: '5BHK, 4 baths',
        floors: 1,
        vastu_mode: 'off',
      },
      brief,
      site,
      attempt: { bedrooms: 5, bathrooms: 4 },
      engine_path: 'v2',
      expect: {
        kind: 'not_supported',
        reason:
          'A one-floor brief holds at most 4 bedrooms (PlanBrief cap); 5 bedrooms need two floors.',
        refusal: contractRefusal({ ...brief, bedrooms: 5, bathrooms: 4 }) ?? '',
      },
    });
    add({
      id: 'five-bed-g1',
      group: 'five_bedrooms',
      tags: ['floors'],
      description: `G+1 with 5 bedrooms (3 below with the kitchen, 2 above) on a ${plotWords(40, 60)} plot, road north (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(40, 60),
        shape: 'rectangle',
        road: 'north',
        rooms: 'G+1: 3BHK below, 2 bedrooms above',
        floors: 2,
        vastu_mode: 'off',
      },
      brief: floorsBrief(site, [floor(3, 2, 'closed'), floor(2, 2, 'none')], 'north'),
      site,
      engine_path: 'multifloor',
      expect: OPTIONS,
    });
  }

  // Vastu: the 30 x 40 ft 2BHK in each orientation, follow, where practical and off.
  for (const [edge, side] of SIDES.entries())
    for (const mode of ['follow', 'practical', 'off'] as const) {
      const site = onRoad(rectFt(30, 40), edge);
      const r: Rooms = { ...BHK[2]!, extras: ['pooja'] };
      add({
        id: `vastu-30x40-${side}-${mode}`,
        group: 'vastu',
        tags: ['orientation', 'pooja'],
        description: `${roomWords(r)} on a ${plotWords(30, 40)} plot, facing ${side}, Vastu ${mode === 'practical' ? 'where practical' : mode} (${SETBACK_WORDS})`,
        inputs: {
          plot: plotWords(30, 40),
          shape: 'rectangle',
          road: side,
          rooms: roomWords(r),
          floors: 1,
          vastu_mode: mode,
        },
        brief: singleBrief(
          site,
          r,
          side,
          mode !== 'off',
          mode === 'practical' ? { vastu_mode: 'practical' } : {},
        ),
        site,
        engine_path: 'v2',
        expect: OPTIONS,
      });
    }

  // Impossible: each must come back with no options and the right cause.
  {
    const site = onRoad(rectFt(20, 30), 0);
    add({
      id: 'impossible-4bhk-20x30',
      group: 'impossible',
      tags: [],
      description: `4BHK on a ${plotWords(20, 30)} plot on one floor (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(20, 30),
        shape: 'rectangle',
        road: 'north',
        rooms: roomWords(BHK[4]!),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(site, BHK[4]!, 'north', false),
      site,
      engine_path: 'v2',
      expect: { kind: 'cannot_fit', cause: expectedSiteCause(site) },
    });
    const narrow = onRoad(rectFt(15, 50), 0);
    add({
      id: 'impossible-parking-15ft',
      group: 'impossible',
      tags: ['parking', 'narrow'],
      description: `1BHK with parking for one car on a ${plotWords(15, 50)} plot (a 15 ft frontage): a car and a room beside it need more width at the road`,
      inputs: {
        plot: plotWords(15, 50),
        shape: 'rectangle',
        road: 'north',
        rooms: `${roomWords(BHK[1]!)}, parking for one car`,
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(narrow, BHK[1]!, 'north', false, { parking_cars: 1 }),
      site: narrow,
      engine_path: 'v2',
      expect: { kind: 'cannot_fit', cause: 'too_narrow' },
    });
    const thin = onRoad(rectFt(12, 60), 0, { front: 1_500, rear: 1_000, side: 1_000 });
    add({
      id: 'impossible-too-narrow-12ft',
      group: 'impossible',
      tags: ['narrow'],
      description: `1BHK on a ${plotWords(12, 60)} plot with 1 m side setbacks: under 2 m left between them`,
      inputs: {
        plot: plotWords(12, 60),
        shape: 'rectangle',
        road: 'north',
        rooms: roomWords(BHK[1]!),
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(thin, BHK[1]!, 'north', false),
      site: thin,
      engine_path: 'v2',
      expect: { kind: 'cannot_fit', cause: 'too_narrow' },
    });
    const tiny = onRoad(rectFt(20, 40), 0);
    add({
      id: 'impossible-g1-stair-20x40',
      group: 'impossible',
      tags: ['floors'],
      description: `G+1 (1BHK below, 1 bedroom above) on a ${plotWords(20, 40)} plot: under the coverage limit the ground floor rooms do not fit, let alone the stair (${SETBACK_WORDS})`,
      inputs: {
        plot: plotWords(20, 40),
        shape: 'rectangle',
        road: 'north',
        rooms: 'G+1: 1BHK below, 1 bedroom above',
        floors: 2,
        vastu_mode: 'off',
      },
      brief: floorsBrief(tiny, [floor(1, 1, 'closed'), floor(1, 1, 'none')], 'north'),
      site: tiny,
      engine_path: 'multifloor',
      // BF-042: with the frame capped to the coverage limit the cause is the cap (calculated in
      // the refusal's CannotFit); before BF-042 the stair was the first thing not to fit.
      expect: { kind: 'cannot_fit', cause: 'rule_cap' },
    });
    const capped = onRoad(rectFt(30, 40), 0, { front: 1_000, rear: 0, side: 0 });
    add({
      id: 'impossible-4bhk-coverage-30x40',
      group: 'impossible',
      tags: [],
      description: `4BHK with 4 baths and every extra on a ${plotWords(30, 40)} plot with small setbacks: the coverage limit decides`,
      inputs: {
        plot: plotWords(30, 40),
        shape: 'rectangle',
        road: 'north',
        rooms: '4BHK, 4 baths, every extra',
        floors: 1,
        vastu_mode: 'off',
      },
      brief: singleBrief(
        capped,
        {
          bedrooms: 4,
          bathrooms: 4,
          extras: ['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'],
        },
        'north',
        false,
      ),
      site: capped,
      engine_path: 'v2',
      expect: { kind: 'cannot_fit', cause: expectedSiteCause(capped) },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The runner

export type RegressionOutcome = 'options' | 'refused' | 'not_supported' | 'threw';

export interface RegressionResult {
  id: string;
  group: RegressionGroup;
  tags: string[];
  description: string;
  inputs: RegressionInputs;
  engine_path: RegressionCase['engine_path'];
  expect: RegressionExpect;
  known_gap: KnownGap | null;
  outcome: RegressionOutcome;
  options: number;
  /** Hard findings in each option (D-BF-0410), in option order. */
  hard_per_option: number[];
  /** Distinct hard rule ids over all options, sorted. */
  hard_rules: string[];
  scores: number[];
  /** The engine's refusal (with its suggestion), the contract's words, or the thrown message. */
  refusal: string | null;
  /** The cause the refusal's words point to (interim until the engine returns `CannotFit`). */
  cause: CannotFitCause | null;
  /** True when the expectation held. */
  held: boolean;
  /** For a known gap: true when the case still fails exactly as recorded. Null otherwise. */
  as_recorded: boolean | null;
  /** Why the case did not hold, in words (null when it held). */
  message: string | null;
  runtime_ms: number | null;
  /** BF-043: the same case through the engines without the hard check hook (before room
   * minimums became hard), when the report asks for it; null otherwise. */
  before: { options: number; with_hard: number } | null;
}

export interface RegressionOptions {
  /** Only these case ids (tests). */
  only?: readonly string[];
  /** A clock for runtimes (the script passes `performance.now`); none: not timed. */
  now?: () => number;
  /** BF-043: also run each case without the hard check hook, for the before and after table. */
  compareBefore?: boolean;
}

interface Ran {
  outcome: RegressionOutcome;
  options: number;
  hard_per_option: number[];
  hard_rules: string[];
  scores: number[];
  refusal: string | null;
  cause: CannotFitCause | null;
}

function runCase(c: RegressionCase): Ran {
  const empty = { options: 0, hard_per_option: [], hard_rules: [], scores: [] };
  if (c.attempt) {
    const words = contractRefusal({ ...c.brief, ...c.attempt });
    if (words) return { outcome: 'not_supported', ...empty, refusal: words, cause: null };
  }
  // BF-043: every case goes through the single entry, which routes by the brief (one floor to
  // v2, two or three to the multi-floor path) and refuses with a structured CannotFit. Strict:
  // a hard finding in a returned option throws (a bug), so the case shows as `threw`.
  const res = generateHome(c.brief, c.site, { strict: true });
  if (!res.ok)
    return {
      outcome: 'refused',
      ...empty,
      refusal: 'cannot_fit' in res ? `${res.reason} ${res.suggestion}`.trim() : null,
      cause: 'cannot_fit' in res ? res.cannot_fit.cause : null,
    };
  const rules = new Set<string>();
  const hard: number[] = [];
  for (const o of res.options) {
    const h = hardFindingsOf([...validatePlan(o.scene), ...engineFindings(o.scene)]);
    hard.push(h.length);
    for (const f of h) rules.add(f.rule_id);
  }
  return {
    outcome: 'options',
    options: res.options.length,
    hard_per_option: hard,
    hard_rules: [...rules].sort(),
    scores: res.options.map((o) => o.score ?? 0),
    refusal: null,
    cause: null,
  };
}

/**
 * BF-043: the case as the engines answered before room minimums became hard (generator v2 or the
 * multi-floor path called directly, no hook, `KEEP` tries): options shown and how many of them
 * carry a hard finding by today's list.
 */
export function runBefore(c: RegressionCase): { options: number; with_hard: number } {
  if (c.attempt && contractRefusal({ ...c.brief, ...c.attempt }))
    return { options: 0, with_hard: 0 };
  const res =
    c.engine_path === 'v2'
      ? generatePlansV2({ brief: singleFloorBrief(c.brief), site: c.site })
      : generatePlansMultiFloor({ brief: c.brief, site: c.site });
  if (!res.ok) return { options: 0, with_hard: 0 };
  return {
    options: res.variants.length,
    with_hard: res.variants.filter(
      (v) => hardFindingsOf([...validatePlan(v.scene), ...engineFindings(v.scene)]).length > 0,
    ).length,
  };
}

/** Whether the expectation held, and the words when it did not. */
function judge(e: RegressionExpect, r: Ran): { held: boolean; message: string | null } {
  const got =
    r.outcome === 'options'
      ? `${r.options} option(s), hard findings ${r.hard_per_option.join(', ')}${r.hard_rules.length ? ` (${r.hard_rules.join(', ')})` : ''}`
      : `${r.outcome}: ${r.refusal ?? ''}${r.cause ? ` [cause ${r.cause}]` : ''}`;
  const fail = (want: string) => ({ held: false, message: `Expected ${want}; got ${got}.` });
  switch (e.kind) {
    case 'options':
      if (r.outcome !== 'options' || r.options < e.min)
        return fail(`at least ${e.min} option(s) with zero hard findings`);
      if (r.hard_per_option.some((n) => n > 0)) return fail('zero hard findings in every option');
      return { held: true, message: null };
    case 'cannot_fit':
      if (r.outcome !== 'refused') return fail(`no options, cause ${e.cause}`);
      if (r.cause !== e.cause) return fail(`no options, cause ${e.cause}`);
      return { held: true, message: null };
    case 'not_supported':
      if (r.outcome !== 'not_supported') return fail(`not supported: ${e.reason}`);
      if (r.refusal !== e.refusal) return fail(`the contract's words "${e.refusal}"`);
      return { held: true, message: null };
  }
}

/** True when the case fails exactly as its known gap records. */
function matchesRecorded(f: RecordedFailure, r: Ran): boolean {
  switch (f.kind) {
    case 'hard_findings':
      return (
        r.outcome === 'options' &&
        r.hard_rules.length === f.rules.length &&
        r.hard_rules.every((x, i) => x === [...f.rules].sort()[i])
      );
    case 'refused':
      return r.outcome === 'refused' && r.cause === f.cause;
    case 'not_supported':
      return r.outcome === 'not_supported';
  }
}

export function runRegressionCase(
  c: RegressionCase,
  now?: () => number,
  compareBefore = false,
): RegressionResult {
  const t0 = now?.() ?? null;
  let ran: Ran;
  try {
    ran = runCase(c);
  } catch (err) {
    ran = {
      outcome: 'threw',
      options: 0,
      hard_per_option: [],
      hard_rules: [],
      scores: [],
      refusal: err instanceof Error ? err.message : String(err),
      cause: null,
    };
  }
  const t = now && t0 !== null ? Math.round((now() - t0) * 10) / 10 : null;
  const j =
    ran.outcome === 'threw'
      ? { held: false, message: `Threw: ${ran.refusal}` }
      : judge(c.expect, ran);
  return {
    id: c.id,
    group: c.group,
    tags: c.tags,
    description: c.description,
    inputs: c.inputs,
    engine_path: c.engine_path,
    expect: c.expect,
    known_gap: c.known_gap ?? null,
    ...ran,
    ...j,
    as_recorded: c.known_gap ? matchesRecorded(c.known_gap.fails_as, ran) : null,
    runtime_ms: t,
    before: compareBefore ? runBefore(c) : null,
  };
}

export interface RegressionGroupSummary {
  group: string;
  cases: number;
  options_shown: number;
  options_with_hard: number;
  held: number;
  known_gaps: number;
}

export interface RegressionReport {
  set: string;
  label: string;
  run_date: string;
  runtime_note: string;
  vastu_note: string;
  cases: number;
  results: RegressionResult[];
  groups: RegressionGroupSummary[];
}

function summarise(group: string, rows: RegressionResult[]): RegressionGroupSummary {
  return {
    group,
    cases: rows.length,
    options_shown: rows.reduce((s, r) => s + r.options, 0),
    options_with_hard: rows.reduce((s, r) => s + r.hard_per_option.filter((n) => n > 0).length, 0),
    held: rows.filter((r) => r.held && !r.known_gap).length,
    known_gaps: rows.filter((r) => r.known_gap).length,
  };
}

export function runRegression(
  opts: RegressionOptions & { runDate?: string } = {},
): RegressionReport {
  const cases = regressionCases().filter((c) => !opts.only || opts.only.includes(c.id));
  const results = cases.map((c) => runRegressionCase(c, opts.now, opts.compareBefore));
  const groups = REGRESSION_GROUPS.map((g) =>
    summarise(
      g,
      results.filter((r) => r.group === g),
    ),
  ).filter((g) => g.cases);
  // Orientation is a tag across the size, irregular, floors and Vastu groups.
  groups.push(
    summarise(
      'orientation (tag)',
      results.filter((r) => r.tags.includes('orientation')),
    ),
  );
  return {
    set: REGRESSION_SET,
    label: REGRESSION_LABEL,
    run_date: opts.runDate ?? 'not recorded',
    runtime_note:
      'Runtimes are machine-specific: measured in Node on the laptop that ran the script.',
    vastu_note:
      'Vastu modes: until BF-192 adds them, "follow" and "where practical" both run as Vastu on, so their results are the same.',
    cases: results.length,
    results,
    groups,
  };
}

const expectWords = (e: RegressionExpect) =>
  e.kind === 'options'
    ? 'options, no hard findings'
    : e.kind === 'cannot_fit'
      ? `cannot fit (${e.cause})`
      : 'not supported';

const outcomeWords = (r: RegressionResult) =>
  r.outcome === 'options'
    ? `${r.options} option${r.options === 1 ? '' : 's'}`
    : r.outcome === 'refused'
      ? `refused${r.cause ? ` (${r.cause})` : ''}`
      : r.outcome === 'not_supported'
        ? 'not supported'
        : 'threw';

const cell = (s: string) => s.replace(/\|/g, '\\|');

/** BF-043: options before and after room minimums became hard, by group (when measured). */
function beforeAfter(r: RegressionReport): string[] {
  if (r.results.some((x) => !x.before)) return [];
  const row = (name: string, rows: RegressionResult[]) => {
    const b = rows.map((x) => x.before!);
    const valid = (x: RegressionResult) =>
      x.outcome === 'options' && x.hard_per_option.every((n) => n === 0);
    const validBefore = (x: RegressionResult) =>
      x.before!.options > 0 && x.before!.with_hard < x.before!.options;
    return `| ${name} | ${b.reduce((s, x) => s + x.options, 0)} | ${b.reduce((s, x) => s + x.with_hard, 0)} | ${rows.filter(validBefore).length} | ${rows.reduce((s, x) => s + x.options, 0)} | ${rows.reduce((s, x) => s + x.hard_per_option.filter((n) => n > 0).length, 0)} | ${rows.filter(valid).length} |`;
  };
  return [
    '## Before and after room minimums became hard (BF-043)',
    '',
    'Before: generator v2 and the multi-floor path called directly, as after BF-042 (no hard check hook). After: `generateHome`, which removes every candidate with a hard finding inside the search, sizes regulated rooms for their minimum inside the walls, and tries up to `KEEP_HARD` layouts per strategy. "Cases with a valid option" counts cases with at least one option and no hard finding in it (after BF-043, every option shown).',
    '',
    '| Group | Options before | With a hard finding before | Cases with a valid option before | Options after | With a hard finding after | Cases with options after |',
    '|---|---|---|---|---|---|---|',
    ...REGRESSION_GROUPS.filter((g) => r.results.some((x) => x.group === g)).map((g) =>
      row(
        g,
        r.results.filter((x) => x.group === g),
      ),
    ),
    row('all', r.results),
    '',
  ];
}

/** The report in plain words: a summary by group, the known gaps, then one row per case. */
export function regressionMarkdown(r: RegressionReport): string {
  const gaps = r.results.filter((x) => x.known_gap);
  return [
    `# Plan generator regression set: ${r.set}`,
    '',
    `Cases: ${r.cases}, ${r.label}. Run date: ${r.run_date}. ${r.runtime_note}`,
    '',
    'Each case says what must happen: options with zero hard findings, or no options with a "cannot fit" cause, or "not supported" with the reason. Hard findings (D-BF-0410): any error, an unreachable room (PL-GEO-04), a plot limit broken (PL-SITE-01 to PL-SITE-04) and a room under its regulation minimum (RM-01, RM-02, RM-04). A known gap is a case that fails today in a recorded way; the prompt that fixes it is named, and the test fails if it starts passing or fails differently.',
    '',
    `${r.vastu_note} Sizes are in feet, as a person says them, with metres in brackets. Setbacks by plot size are a Tatva assumption on national guidance, not a by-law.`,
    '',
    '## Summary by group',
    '',
    '| Group | Cases | Options shown | Options with any hard finding | Held (no gap) | Known gaps |',
    '|---|---|---|---|---|---|',
    ...r.groups.map(
      (g) =>
        `| ${g.group} | ${g.cases} | ${g.options_shown} | ${g.options_with_hard} | ${g.held} | ${g.known_gaps} |`,
    ),
    '',
    ...beforeAfter(r),
    '## Known gaps',
    '',
    gaps.length ? '| Case | Fixed by | Fails today as | Still as recorded | Note |' : 'None.',
    ...(gaps.length ? ['|---|---|---|---|---|'] : []),
    ...gaps.map((x) => {
      const f = x.known_gap!.fails_as;
      const as =
        f.kind === 'hard_findings'
          ? `options with ${f.rules.join(', ')}`
          : f.kind === 'refused'
            ? `refused${f.cause ? ` (${f.cause})` : ''}`
            : 'not supported';
      return `| ${x.id} | ${x.known_gap!.fixed_by} | ${as} | ${x.as_recorded ? 'yes' : 'no'} | ${cell(x.known_gap!.note)} |`;
    }),
    '',
    '## Every case',
    '',
    '| Case | Group | Inputs | Expected | Outcome | Options | Scores | Hard findings per option | Known gap | ms |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...r.results.map((x) => {
      const i = x.inputs;
      const inputs = `${i.plot}; ${i.shape.replace('_', ' ')}; road ${i.road}; ${i.rooms}; ${i.floors} floor${i.floors === 1 ? '' : 's'}; Vastu ${i.vastu_mode}`;
      const hard = x.hard_per_option.length
        ? `${x.hard_per_option.join(', ')}${x.hard_rules.length ? ` (${x.hard_rules.join(', ')})` : ''}`
        : '-';
      return `| ${x.id} | ${x.group} | ${cell(inputs)} | ${expectWords(x.expect)} | ${outcomeWords(x)} | ${x.options} | ${x.scores.join(', ') || '-'} | ${hard} | ${x.known_gap ? x.known_gap.fixed_by : '-'} | ${x.runtime_ms ?? '-'} |`;
    }),
    '',
  ].join('\n');
}
