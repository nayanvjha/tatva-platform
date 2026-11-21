import type { HomeRequirements, PlanDisplayUnits, PlanFinding, PlanScene } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis } from './analyse';
import { builtUpArea } from './areas';
import { type CannotFit, roomToSpare } from './cannot-fit';
import {
  areaAbout,
  feetInches,
  metres,
  roomSize,
  type SimpleUnits,
  simpleUnits,
} from './display-units';
import { pairKey, statsFromPlan } from './generate-v2/score';
import { VASTU_NOTE } from './generate-v2/vastu-score';
import { vastuResultWords } from './vastu/words';
import type { HomeOption } from './generate-home';
import { isCarPorchRoom } from './india/parking';
import { openSpaceOf } from './site-limits';

/**
 * BF-050: what the option cards and the compare view say about each layout `generateHome` offers,
 * in homeowner words and the person's units. Pure (no React). Every number in these strings is
 * measured from the option's own plan at the time of the call (room outlines inside the walls,
 * `builtUpArea`, `openSpaceOf`, the shared walls and doors of `statsFromPlan`); none is typed.
 * The sentences are templates filled from those numbers, made by Tatva's layout rules, not by a
 * language model. No score, rule id or engine name is ever part of the text.
 */

/** What these functions read of an option (a stored option has no engine `variant`). */
export type OptionView = Pick<HomeOption, 'key' | 'title' | 'scene' | 'soft_findings' | 'vastu'> &
  Partial<Pick<HomeOption, 'vastu_summary' | 'vastu_conflicts'>>;

/** D-BF-0500 (REVIEW): a measure separates options only above these (tuning values, estimates). */
export const OPTION_THRESHOLDS = Object.freeze({
  /** Areas: 1 m². */
  area_mm2: 1_000_000,
  /** Counts: at least one whole room. */
  count: 1,
  /** Distances: 1 m. */
  distance_mm: 1_000,
});

const BEDROOM_TYPES = new Set(['bedroom', 'master_bedroom', 'kids_bedroom']);
const WET_TYPES = new Set(['kitchen', 'bathroom', 'utility']);

interface RoomMeasure {
  id: string;
  type: string;
  name: string;
  level: string;
  area_mm2: number;
  w_mm: number;
  d_mm: number;
  centre: Point;
  exterior_mm: number;
}

/** Everything measured once per option. */
export interface OptionMeasures {
  rooms: RoomMeasure[];
  bedrooms: number;
  bathrooms: number;
  built_up_mm2: number | null;
  open_space_mm2: number | null;
  living: RoomMeasure | null;
  master: RoomMeasure | null;
  /** Rooms (not the passage or the car porch) with some outside wall, and of how many. */
  outside_wall_rooms: number;
  outside_wall_of: number;
  passage_mm2: number;
  /** The widest gap between the centres of two wet rooms on one floor (null with fewer than two). */
  wet_spread_mm: number | null;
  kitchen_by_dining: boolean | null;
  /** The room the front door opens into. */
  entrance_room: string | null;
  /** Where the front door sits on the front: near a corner or in the middle. */
  entrance_place: 'corner' | 'middle' | null;
  /** Each room's depth from the front (0 at the front, 1 at the back), by room id. */
  depth_of: Map<string, number>;
  kitchen: 'open' | 'closed' | null;
  vastu_met: number | null;
  vastu_of: number | null;
}

function box(poly: readonly Point[]) {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const cache = new WeakMap<PlanScene, OptionMeasures>();

/** Measures an option's plan, every floor (each floor's own analysis). */
export function measureOption(scene: PlanScene): OptionMeasures {
  const hit = cache.get(scene);
  if (hit) return hit;
  const levels = scene.levels.filter((l) => scene.nodes.some((n) => n.level_id === l.id));
  const rooms: RoomMeasure[] = [];
  let built: number | null = 0;
  let passage = 0;
  let wetSpread: number | null = null;
  let kitchenByDining: boolean | null = null;
  let entranceRoom: string | null = null;
  let entrancePlace: 'corner' | 'middle' | null = null;
  const depthOf = new Map<string, number>();
  let outsideRooms = 0;
  let outsideOf = 0;
  for (const l of levels.length ? levels : [null]) {
    const id = l?.id ?? null;
    const an: PlanAnalysis = analysePlan(scene, id);
    const stats = statsFromPlan(scene, undefined, {}, an);
    const b: number | null = built === null ? null : builtUpArea(scene, an, id).value_mm2;
    built = b === null || built === null ? null : built + b;
    passage += stats.passageArea;
    const here: RoomMeasure[] = [];
    for (const g of an.rooms) {
      const outline = g.inner_polygon.length ? g.inner_polygon : g.polygon;
      if (!outline || !outline.length) continue;
      const bb = box(outline);
      const stat = stats.rooms.get(g.room.id);
      here.push({
        id: g.room.id,
        type: g.room.type,
        name: g.room.name,
        level: id ?? '',
        area_mm2: g.net_area_mm2,
        w_mm: bb.x1 - bb.x0,
        d_mm: bb.y1 - bb.y0,
        centre: stat?.centre ?? { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2 },
        exterior_mm: stat?.exterior ?? 0,
      });
    }
    for (const r of here) {
      if (r.id === 'passage' || r.name === 'Passage' || isCarPorchRoom(r as never)) continue;
      outsideOf++;
      if (r.exterior_mm > 0) outsideRooms++;
    }
    const wet = here.filter((r) => WET_TYPES.has(r.type));
    for (let i = 0; i < wet.length; i++)
      for (let j = i + 1; j < wet.length; j++) {
        const d = Math.hypot(
          wet[i]!.centre.x - wet[j]!.centre.x,
          wet[i]!.centre.y - wet[j]!.centre.y,
        );
        wetSpread = Math.max(wetSpread ?? 0, d);
      }
    const k = here.find((r) => r.type === 'kitchen');
    const din = here.find((r) => r.type === 'dining');
    if (k && din && kitchenByDining === null) {
      const key = pairKey(k.id, din.id);
      kitchenByDining =
        (stats.shared.get(key) ?? 0) > 0 || stats.doors.some(([a, c]) => pairKey(a, c) === key);
    }
    // The front door: an opening with a room on one side only. The front is the side of the
    // plan's box the door sits on; each room's depth is measured from it.
    const pts = scene.nodes
      .filter((n) => !id || n.level_id === id)
      .map((n) => ({ x: n.x_mm, y: n.y_mm }));
    if (pts.length && entranceRoom === null) {
      const pb = box(pts);
      const door = an.openings.find(
        (o) =>
          o.opening.kind === 'door' && o.centre && (o.sides[0] === null) !== (o.sides[1] === null),
      );
      if (door?.centre) {
        const roomId = door.sides[0] ?? door.sides[1];
        entranceRoom = here.find((r) => r.id === roomId)?.name ?? null;
        const c = door.centre;
        const gaps = [
          { side: 'top', d: c.y - pb.y0 },
          { side: 'bottom', d: pb.y1 - c.y },
          { side: 'left', d: c.x - pb.x0 },
          { side: 'right', d: pb.x1 - c.x },
        ].sort((a, z) => a.d - z.d);
        const side = gaps[0]!.side;
        const W = Math.max(1, pb.x1 - pb.x0);
        const D = Math.max(1, pb.y1 - pb.y0);
        const along = side === 'top' || side === 'bottom' ? (c.x - pb.x0) / W : (c.y - pb.y0) / D;
        entrancePlace = along < 1 / 3 || along > 2 / 3 ? 'corner' : 'middle';
        for (const r of here) {
          const depth =
            side === 'top'
              ? (r.centre.y - pb.y0) / D
              : side === 'bottom'
                ? (pb.y1 - r.centre.y) / D
                : side === 'left'
                  ? (r.centre.x - pb.x0) / W
                  : (pb.x1 - r.centre.x) / W;
          depthOf.set(r.id, depth);
        }
      }
    }
    rooms.push(...here);
  }
  const largest = (pred: (r: RoomMeasure) => boolean) =>
    rooms.filter(pred).sort((a, b) => b.area_mm2 - a.area_mm2)[0] ?? null;
  const master =
    largest((r) => r.type === 'master_bedroom') ?? largest((r) => BEDROOM_TYPES.has(r.type));
  const open = openSpaceOf(scene);
  const kitchen = scene.brief?.kitchen ?? null;
  const out: OptionMeasures = {
    rooms,
    bedrooms: rooms.filter((r) => BEDROOM_TYPES.has(r.type)).length,
    bathrooms: rooms.filter((r) => r.type === 'bathroom').length,
    built_up_mm2: built,
    open_space_mm2: open ? open.area_mm2 : null,
    living: largest((r) => r.type === 'living'),
    master,
    outside_wall_rooms: outsideRooms,
    outside_wall_of: outsideOf,
    passage_mm2: passage,
    wet_spread_mm: wetSpread,
    kitchen_by_dining: kitchenByDining,
    entrance_room: entranceRoom,
    entrance_place: entrancePlace,
    depth_of: depthOf,
    kitchen: kitchen === 'open' || kitchen === 'closed' ? kitchen : null,
    vastu_met: null,
    vastu_of: null,
  };
  cache.set(scene, out);
  return out;
}

function vastuCounts(o: OptionView): { met: number; of: number } | null {
  return o.vastu && o.vastu.of > 0 ? { met: o.vastu.met, of: o.vastu.of } : null;
}

const lenText = (mm: number, u: SimpleUnits) => (u === 'metric' ? metres(mm) : feetInches(mm));
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const NUMBER_WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const word = (n: number) => NUMBER_WORD[n] ?? String(n);
/** "Design A" (copy deck `options.name`). */
export const optionName = (o: Pick<OptionView, 'key'>) => `Design ${o.key}`;

// ---------------------------------------------------------------------------------------------
// Facts

export interface OptionFacts {
  bedrooms: number;
  bathrooms: number;
  /** "3 bedrooms". */
  bedrooms_text: string;
  bathrooms_text: string;
  /** "about 1,150 sq ft (107 m²)", or null when the outer walls are not closed. */
  built_up: string | null;
  /** "14 ft x 16 ft" (width by depth inside the walls). */
  living: string | null;
  master: string | null;
  kitchen: 'Open kitchen' | 'Closed kitchen' | null;
  /** The plot's open space left by the home; null without a plot. */
  open_space: string | null;
}

export function optionFacts(option: OptionView, units: PlanDisplayUnits): OptionFacts {
  const u = simpleUnits(units);
  const m = measureOption(option.scene);
  return {
    bedrooms: m.bedrooms,
    bathrooms: m.bathrooms,
    bedrooms_text: plural(m.bedrooms, 'bedroom', 'bedrooms'),
    bathrooms_text: plural(m.bathrooms, 'bathroom', 'bathrooms'),
    built_up: m.built_up_mm2 === null ? null : areaAbout(m.built_up_mm2, u),
    living: m.living ? roomSize(m.living.w_mm, m.living.d_mm, u) : null,
    master: m.master ? roomSize(m.master.w_mm, m.master.d_mm, u) : null,
    kitchen:
      m.kitchen === 'open' ? 'Open kitchen' : m.kitchen === 'closed' ? 'Closed kitchen' : null,
    open_space: m.open_space_mm2 === null ? null : areaAbout(m.open_space_mm2, u),
  };
}

// ---------------------------------------------------------------------------------------------
// Strengths

interface Candidate {
  id: string;
  /** The measure, or null when the option has none; `better` says which way is best. */
  value: (o: OptionView, m: OptionMeasures) => number | null;
  better: 'more' | 'less';
  threshold: number;
  text: (o: OptionView, m: OptionMeasures, u: SimpleUnits) => string;
}

/** D-BF-0501 (REVIEW): the fixed list of measured strengths, in the order they are tried. */
export const STRENGTH_CANDIDATES: readonly Candidate[] = [
  {
    id: 'living',
    value: (_, m) => m.living?.area_mm2 ?? null,
    better: 'more',
    threshold: OPTION_THRESHOLDS.area_mm2,
    text: (_, m, u) => `Biggest living room: ${roomSize(m.living!.w_mm, m.living!.d_mm, u)}`,
  },
  {
    id: 'master',
    value: (_, m) => m.master?.area_mm2 ?? null,
    better: 'more',
    threshold: OPTION_THRESHOLDS.area_mm2,
    text: (_, m, u) => `Biggest main bedroom: ${roomSize(m.master!.w_mm, m.master!.d_mm, u)}`,
  },
  {
    id: 'outside_walls',
    value: (_, m) => m.outside_wall_rooms,
    better: 'more',
    threshold: OPTION_THRESHOLDS.count,
    text: (_, m) =>
      `Most rooms with an outside wall: ${m.outside_wall_rooms} of ${m.outside_wall_of}`,
  },
  {
    id: 'passages',
    value: (_, m) => m.passage_mm2,
    better: 'less',
    threshold: OPTION_THRESHOLDS.area_mm2,
    text: (_, m, u) => `Least space spent on passages: ${areaAbout(m.passage_mm2, u)}`,
  },
  {
    id: 'wet_rooms',
    value: (_, m) => m.wet_spread_mm,
    better: 'less',
    threshold: OPTION_THRESHOLDS.distance_mm,
    text: (_, m, u) =>
      `Kitchen and bathrooms closest together: all within about ${lenText(m.wet_spread_mm!, u)}`,
  },
  {
    id: 'built_up',
    value: (_, m) => m.built_up_mm2,
    better: 'less',
    threshold: OPTION_THRESHOLDS.area_mm2,
    text: (_, m, u) => `Smallest built-up area: ${areaAbout(m.built_up_mm2!, u)}`,
  },
  {
    id: 'vastu',
    value: (o) => vastuCounts(o)?.met ?? null,
    better: 'more',
    threshold: OPTION_THRESHOLDS.count,
    text: (o) => {
      const v = vastuCounts(o)!;
      return `Most Vastu preferences met: ${v.met} of ${v.of}`;
    },
  },
];

/** True when `i` beats every other option on `c` by at least the threshold (strictly best). */
function strictlyBest(c: Candidate, values: (number | null)[], i: number): boolean {
  const v = values[i];
  if (v === null || v === undefined) return false;
  return values.every((w, j) => {
    if (j === i) return true;
    if (w === null || w === undefined) return true;
    return c.better === 'more' ? v - w >= c.threshold : w - v >= c.threshold;
  });
}

export interface OptionStrength {
  /** The candidate claimed, or `title` when none was. */
  id: string;
  text: string;
}

/**
 * One strength per option: the first candidate on which that option is strictly best among the
 * options shown by at least the threshold; ties fall through to the next candidate; with none
 * left (or only one option shown) the layout's plain title. Strengths are distinct by
 * construction: only one option can be strictly best on a measure.
 */
export function optionStrengths(
  options: readonly OptionView[],
  units: PlanDisplayUnits,
): OptionStrength[] {
  const u = simpleUnits(units);
  const ms = options.map((o) => measureOption(o.scene));
  return options.map((o, i) => {
    if (options.length > 1)
      for (const c of STRENGTH_CANDIDATES) {
        const values = options.map((x, j) => c.value(x, ms[j]!));
        // A measure some option lacks is not compared (an option without Vastu is not "beaten").
        if (values.filter((v) => v !== null).length < 2) continue;
        if (strictlyBest(c, values, i)) return { id: c.id, text: c.text(o, ms[i]!, u) };
      }
    return { id: 'title', text: o.title };
  });
}

// ---------------------------------------------------------------------------------------------
// Compare

export interface OptionDifference {
  topic: string;
  /** One value per option, in the options' order. */
  values: string[];
  plain: string;
}

function numericDiff(
  topic: string,
  options: readonly OptionView[],
  nums: (number | null)[],
  shown: string[],
  threshold: number,
  most: string,
  least: string,
): OptionDifference | null {
  if (nums.some((n) => n === null)) return null;
  const n = nums as number[];
  const hi = n.indexOf(Math.max(...n));
  const lo = n.indexOf(Math.min(...n));
  if (n[hi]! - n[lo]! < threshold) return null;
  return {
    topic,
    values: shown,
    plain: `${optionName(options[hi]!)} ${most} (${shown[hi]}); ${optionName(options[lo]!)} ${least} (${shown[lo]}).`,
  };
}

function wordDiff(
  topic: string,
  options: readonly OptionView[],
  values: (string | null)[],
  lead: string,
): OptionDifference | null {
  if (values.some((v) => v === null)) return null;
  const vs = values as string[];
  if (new Set(vs).size < 2) return null;
  const groups = [...new Set(vs)].map(
    (v) =>
      `${v} in ${options
        .filter((_, i) => vs[i] === v)
        .map(optionName)
        .join(' and ')}`,
  );
  return { topic, values: vs, plain: `${lead}: ${groups.join('; ')}.` };
}

/**
 * The plain differences between two or three options, only where they differ by more than the
 * thresholds (areas 1 m², counts one room) or in kind. An empty list means the sizes are similar.
 */
export function compareOptions(
  options: readonly OptionView[],
  units: PlanDisplayUnits,
): OptionDifference[] {
  if (options.length < 2) return [];
  const ms = options.map((o) => measureOption(o.scene));
  const f = options.map((o) => optionFacts(o, units));
  const out: (OptionDifference | null)[] = [
    numericDiff(
      'Bedrooms',
      options,
      ms.map((m) => m.bedrooms),
      f.map((x) => x.bedrooms_text),
      OPTION_THRESHOLDS.count,
      'has the most bedrooms',
      'the fewest',
    ),
    numericDiff(
      'Bathrooms',
      options,
      ms.map((m) => m.bathrooms),
      f.map((x) => x.bathrooms_text),
      OPTION_THRESHOLDS.count,
      'has the most bathrooms',
      'the fewest',
    ),
    numericDiff(
      'Built-up area',
      options,
      ms.map((m) => m.built_up_mm2),
      f.map((x) => x.built_up ?? ''),
      OPTION_THRESHOLDS.area_mm2,
      'is the largest home',
      'the smallest',
    ),
    numericDiff(
      'Living room',
      options,
      ms.map((m) => m.living?.area_mm2 ?? null),
      f.map((x) => x.living ?? ''),
      OPTION_THRESHOLDS.area_mm2,
      'has the biggest living room',
      'the smallest',
    ),
    numericDiff(
      'Main bedroom',
      options,
      ms.map((m) => m.master?.area_mm2 ?? null),
      f.map((x) => x.master ?? ''),
      OPTION_THRESHOLDS.area_mm2,
      'has the biggest main bedroom',
      'the smallest',
    ),
    wordDiff(
      'Kitchen',
      options,
      f.map((x) => (x.kitchen ? lower(x.kitchen) : null)),
      'Kitchen',
    ),
    numericDiff(
      'Open space',
      options,
      ms.map((m) => m.open_space_mm2),
      f.map((x) => x.open_space ?? ''),
      OPTION_THRESHOLDS.area_mm2,
      'leaves the most open space on the plot',
      'the least',
    ),
    wordDiff(
      'Kitchen and dining',
      options,
      ms.map((m) =>
        m.kitchen_by_dining === null
          ? null
          : m.kitchen_by_dining
            ? 'next to the dining area'
            : 'away from the dining area',
      ),
      'The kitchen is',
    ),
    wordDiff(
      'Front door',
      options,
      ms.map((m) =>
        m.entrance_room
          ? `into the ${lower(m.entrance_room)}${m.entrance_place === 'corner' ? ', near a corner' : ''}`
          : null,
      ),
      'The front door opens',
    ),
  ];
  return out.filter((d): d is OptionDifference => d !== null);
}

// ---------------------------------------------------------------------------------------------
// Checks and Vastu

export interface ChecksStatus {
  status: 'ok' | 'attention';
  /** "Looks good", "1 thing needs attention" or "3 things need attention". */
  text: string;
  /** Soft findings that are warnings (or errors that are not hard). */
  count: number;
  /** "Not checked" for plot limits when no plot rules were known (no plot on the plan). */
  plot_limits: 'checked' | 'not_checked';
}

const attention = (f: PlanFinding) => f.severity !== 'info';

/** One plain status line. Never "Important issue": options with hard findings never arrive. */
export function checksStatus(option: Pick<OptionView, 'scene' | 'soft_findings'>): ChecksStatus {
  const count = option.soft_findings.filter(attention).length;
  return {
    status: count ? 'attention' : 'ok',
    text:
      count === 0
        ? 'Looks good'
        : count === 1
          ? '1 thing needs attention'
          : `${count} things need attention`,
    count,
    plot_limits: option.scene.site ? 'checked' : 'not_checked',
  };
}

export const VASTU_NOT_CHECKED_FACING = 'Vastu not checked yet: tell us which way the front faces';
export const VASTU_NOT_CHECKED_OPTION = 'Vastu not checked for this design';

/**
 * The Vastu line, or null when Vastu was not asked for. Never "100%" and never "fully Vastu
 * compliant": a count of the person's own preferences and the note that it is a preference.
 */
export function vastuSummary(
  option: Pick<OptionView, 'vastu' | 'vastu_summary'>,
  requirements: Pick<HomeRequirements, 'vastu_mode' | 'facing' | 'north'> | null,
): string | null {
  if (!requirements) return null;
  if (requirements.vastu_mode !== 'follow' && requirements.vastu_mode !== 'practical') return null;
  if (!requirements.facing && !requirements.north) return VASTU_NOT_CHECKED_FACING;
  // BF-192: the option's own sentence, then the plan label.
  if (option.vastu_summary && option.vastu?.label)
    return `${option.vastu_summary} ${vastuResultWords(option.vastu.label)}.`;
  const v = vastuCounts(option as OptionView);
  if (!v) return VASTU_NOT_CHECKED_OPTION;
  return `Vastu: ${v.met} of ${v.of} of your preferences met. ${VASTU_NOTE}`;
}

// ---------------------------------------------------------------------------------------------
// The thumbnail's text alternative

const where = (d: number | undefined) =>
  d === undefined ? null : d < 1 / 3 ? 'at the front' : d > 2 / 3 ? 'at the back' : 'in the middle';

/** "Design A: living room at the front, three bedrooms at the back". */
export function optionAlt(option: Pick<OptionView, 'key' | 'scene' | 'title'>): string {
  const m = measureOption(option.scene);
  const parts: string[] = [];
  if (m.living) {
    const w = where(m.depth_of.get(m.living.id));
    if (w) parts.push(`living room ${w}`);
  }
  const beds = m.rooms.filter((r) => BEDROOM_TYPES.has(r.type));
  if (beds.length) {
    const places = beds.map((b) => where(m.depth_of.get(b.id)));
    const common = places.every((p) => p && p === places[0]) ? places[0] : null;
    const count = `${word(beds.length)} bedroom${beds.length === 1 ? '' : 's'}`;
    parts.push(common ? `${count} ${common}` : count);
  }
  return `${optionName(option)}: ${parts.length ? parts.join(', ') : lower(option.title)}`;
}

// ---------------------------------------------------------------------------------------------
// Cannot fit

/** Plain headings per cause (BF-050 item 8). */
export const CANNOT_FIT_HEADINGS: Readonly<Record<CannotFit['cause'], string>> = Object.freeze({
  too_small: 'Your plot is too small for everything you asked for',
  too_narrow: 'Your plot is too narrow at the front for this',
  rule_cap: 'The plot rules allow less building than this needs',
  shape_unsupported: 'Tatva cannot lay out this plot shape yet',
  stair_no_space: 'There is no room for a stair with these rooms',
  too_long: 'Working this out took too long',
  engine_error: 'Tatva could not make layouts just now',
});

/** BF-198 (D-BF-1986): the heading when the plot is big enough but no layout fitted every room. */
export const TOO_SMALL_ROOM_TO_SPARE_HEADING =
  'Tatva could not fit every room at its smallest size';

export interface CannotFitView {
  heading: string;
  /** One sentence with the engine's numbers in the person's units. */
  sentence: string;
  /** The rule's source, when the limit has one. */
  source: string | null;
}

export function cannotFitView(cf: CannotFit, units: PlanDisplayUnits): CannotFitView {
  const u = simpleUnits(units);
  const n = cf.numbers;
  const area = (mm2: number) => areaAbout(mm2, u);
  const len = (mm: number) => `about ${lenText(mm, u)}`;
  const has = (...k: string[]) => k.every((x) => typeof n[x] === 'number');
  let sentence: string;
  switch (cf.cause) {
    case 'too_small':
      // BF-198 (D-BF-1986): the plot passes Tatva's own area test, so it is not too small; the
      // layouts tried could not give every room its least size (generator v1's fixed layouts do
      // this most). The heading and the sentence say so.
      if (roomToSpare(n))
        return {
          heading: TOO_SMALL_ROOM_TO_SPARE_HEADING,
          sentence: `Your plot allows ${area(n.available_mm2!)}, enough for these rooms (${area(n.need_mm2!)} at their smallest sizes), but every layout Tatva tried left a room below its smallest size.`,
          source: cf.limit?.source ?? null,
        };
      sentence = has('need_mm2', 'available_mm2')
        ? `These rooms need at least ${area(n.need_mm2!)} at their smallest sizes. Your plot allows ${area(n.available_mm2!)}; walls and passages need more.`
        : has('width_mm', 'depth_mm')
          ? `The space you can build on is ${len(n.width_mm!)} by ${len(n.depth_mm!)}, too small for these rooms.`
          : 'These rooms need more space than your plot allows.';
      break;
    case 'too_narrow':
      sentence = has('frontage_mm', 'needed_mm')
        ? `The road side has ${len(n.frontage_mm!)} after the open space at the sides. The parking and a room beside it need ${len(n.needed_mm!)}.`
        : has('frame_depth_mm', 'min_depth_mm') && n.frame_depth_mm! < n.min_depth_mm!
          ? `From the entrance the home can be ${len(n.frame_depth_mm!)} deep. These rooms need ${len(n.min_depth_mm!)}, one behind the other.`
          : has('width_mm', 'min_width_mm')
            ? `The space you can build on is ${len(n.width_mm!)} across at its narrowest. These rooms need ${len(n.min_width_mm!)}.`
            : has('width_mm', 'depth_mm')
              ? `Tatva could not reach every room through a door on a space ${len(n.width_mm!)} by ${len(n.depth_mm!)}.`
              : 'Tatva could not reach every room through a door on this plot.';
      break;
    case 'rule_cap':
      sentence = has('floors', 'max_floors')
        ? `You asked for ${plural(n.floors!, 'floor', 'floors')}. The plot rules allow ${plural(n.max_floors!, 'floor', 'floors')}.`
        : has('height_mm', 'max_height_mm')
          ? `This home would be ${len(n.height_mm!)} tall. The plot rules allow ${len(n.max_height_mm!)}.`
          : has('need_mm2', 'available_mm2')
            ? `These rooms need at least ${area(n.need_mm2!)}. The plot rules allow ${area(n.available_mm2!)} of building.`
            : 'Every layout Tatva tried went over a plot limit.';
      break;
    case 'stair_no_space':
      sentence = has('hall_mm2', 'floor_area_mm2')
        ? `A stair needs ${area(n.hall_mm2!)} on every floor, and with these rooms a floor of ${area(n.floor_area_mm2!)} has no space left for it.`
        : has('stair_kinds_tried')
          ? `Tatva tried ${plural(n.stair_kinds_tried!, 'kind of stair', 'kinds of stair')} and none fits with these rooms.`
          : 'Tatva could not fit a stair that reaches every floor.';
      break;
    case 'shape_unsupported':
      sentence = has('corners')
        ? `The space you can build on has ${n.corners} corners. Tatva lays out four-cornered spaces only for now.`
        : has('parking_cars')
          ? 'This way of making layouts does not draw parking.'
          : 'Tatva cannot lay out this shape yet.';
      break;
    case 'too_long':
      sentence = 'Working out these layouts took longer than Tatva allows. Nothing was changed.';
      break;
    default:
      sentence = 'Tatva could not make layouts just now. Nothing was changed.';
  }
  return { heading: CANNOT_FIT_HEADINGS[cf.cause], sentence, source: cf.limit?.source ?? null };
}
