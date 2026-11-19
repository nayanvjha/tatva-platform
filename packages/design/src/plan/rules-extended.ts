import type { PlanFinding, PlanScene, RoomType } from '@tatva/contracts';
import { pointInPolygon, type Point, type Polygon } from '../geometry';
import type { PlanAnalysis, RoomGeom } from './analyse';
import { furnitureBlocksFloor, furnitureFootprint } from './furniture/clearance';
import { PASSAGE_MM, WINDOW_FLOOR_RATIO, isHabitable } from './india';

/**
 * DS-053 (run by BF-141): the extended plan checks. Every rule is data in `EXTENDED_RULES`, with a
 * basis and a source. A value Tatva has not read in a cited source is `verified: false`, basis
 * `assumption`, and its source says "Tatva assumption, REVIEW" (the `SRV-01` pattern in
 * `rules.ts`). The families DS-053 lists that earlier prompts already check are not repeated:
 * furniture clearances and door sweeps (BF-090), ventilation of wet rooms (DS-052), stairs
 * (DS-015) and window area (PS-1). This file adds circulation and basic accessibility, and the
 * per-room light
 * table the report shows.
 *
 * A rule that throws on a degenerate shape does not stop the others: it gives one `info` finding
 * `PL-CHECK-ERR` naming the rule (DS-053 section 12).
 */

export type ExtendedRuleFamily = 'circulation' | 'accessibility';

export interface ExtendedRule {
  id: string;
  family: ExtendedRuleFamily;
  title: string;
  basis: PlanFinding['basis'];
  severity: PlanFinding['severity'];
  value: number;
  unit: 'mm';
  source: string;
  verified: boolean;
}

/** The label every unread threshold carries (rule register test). */
export const ASSUMPTION_LABEL = 'Tatva assumption, REVIEW';

const HG_2021 =
  'Harmonised Guidelines and Standards for Universal Accessibility in India 2021 (Ministry of Housing and Urban Affairs), candidate source not yet read by Tatva';

export const EXTENDED_RULES = [
  {
    id: 'PL-CIRC-01',
    family: 'circulation',
    title: 'Passage narrower than the walking width',
    basis: 'assumption',
    severity: 'warning',
    value: PASSAGE_MM,
    unit: 'mm',
    source: `${ASSUMPTION_LABEL}: passage clear width (india.ts PASSAGE_MM, from the 27/01 H5 path example of 750 mm plus walls)`,
    verified: false,
  },
  {
    id: 'PL-ACC-01',
    family: 'accessibility',
    title: 'Door narrower than a step-free door',
    basis: 'assumption',
    severity: 'info',
    value: 900,
    unit: 'mm',
    source: `${ASSUMPTION_LABEL}: 900 mm clear door width; to be checked against the ${HG_2021}`,
    verified: false,
  },
  {
    id: 'PL-ACC-02',
    family: 'accessibility',
    title: 'No clear turning circle',
    basis: 'assumption',
    severity: 'info',
    value: 1_500,
    unit: 'mm',
    source: `${ASSUMPTION_LABEL}: 1,500 mm turning circle for a wheelchair; to be checked against the ${HG_2021}`,
    verified: false,
  },
] as const satisfies readonly ExtendedRule[];

export type ExtendedRuleId = (typeof EXTENDED_RULES)[number]['id'];

export function extendedRule(id: ExtendedRuleId): ExtendedRule {
  return EXTENDED_RULES.find((r) => r.id === id)!;
}

/** The family of any rule id, for the report's sections (PS-1 and later ids included). */
export function ruleFamily(ruleId: string): string {
  const prefix = /^(?:PL-)?([A-Z]+)/.exec(ruleId)?.[1] ?? '';
  if (/^VR$/.test(prefix) || prefix === 'VASTU') return 'vastu';
  const family: Record<string, string> = {
    FURN: 'furniture',
    CIRC: 'circulation',
    ACC: 'accessibility',
    STAIR: 'stairs',
    VOID: 'stairs',
    LVL: 'stairs',
    VENT: 'light_air',
    WIN: 'light_air',
    WET: 'light_air',
    KIT: 'light_air',
    SITE: 'site',
    RM: 'room_sizes',
    DOOR: 'room_sizes',
  };
  return family[prefix] ?? 'layout';
}

/** The words for a circulation room: the generators name the passage "Passage" (type `other`). */
const CIRCULATION_NAME = /\b(passage|corridor|lobby|hallway)\b/i;
export function isCirculationRoom(room: { type: RoomType; name: string }): boolean {
  return room.type === 'foyer' || CIRCULATION_NAME.test(room.name);
}

const mm = (v: number) => Math.round(v).toLocaleString('en-IN');

/** The step the turning circle's centre is searched on (estimate; a finer grid finds no more space
 * than the 1 mm geometry tolerance at the room sizes the plan allows). */
export const TURNING_SEARCH_STEP_MM = 100;

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distToEdges(p: Point, poly: Polygon): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++)
    d = Math.min(d, distToSegment(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return d;
}

/**
 * True when a circle of `diameterMm` fits on the room's floor (inside the wall faces, outside its
 * holes) without touching a floor-standing piece of furniture. Pure, deterministic grid search.
 */
export function turningCircleFits(
  g: RoomGeom,
  obstacles: readonly Polygon[],
  diameterMm: number,
): boolean {
  const floor: Point[] | null = g.inner_polygon.length >= 3 ? g.inner_polygon : g.polygon;
  if (!floor || floor.length < 3) throw new Error('room has no floor outline');
  const r = diameterMm / 2;
  const xs = floor.map((p) => p.x);
  const ys = floor.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (!Number.isFinite(x0 + x1 + y0 + y1)) throw new Error('room outline is not finite');
  for (let x = x0 + r; x <= x1 - r + 0.5; x += TURNING_SEARCH_STEP_MM)
    for (let y = y0 + r; y <= y1 - r + 0.5; y += TURNING_SEARCH_STEP_MM) {
      const c = { x, y };
      if (!pointInPolygon(c, floor) || distToEdges(c, floor) < r - 1) continue;
      if (g.inner_holes.some((h) => pointInPolygon(c, h) || distToEdges(c, h) < r - 1)) continue;
      if (obstacles.some((o) => pointInPolygon(c, o) || distToEdges(c, o) < r - 1)) continue;
      return true;
    }
  return false;
}

/** The person asked for a home that suits elders: accessibility findings become warnings. */
export function stepFreeAsked(plan: PlanScene): boolean {
  return plan.brief?.priorities.includes('elders') ?? false;
}

type Kind = 'living' | 'bedroom' | 'bathroom' | 'kitchen';
const KIND_OF = (t: RoomType): Kind | null =>
  t === 'living'
    ? 'living'
    : t === 'bedroom' || t === 'master_bedroom' || t === 'kids_bedroom'
      ? 'bedroom'
      : t === 'bathroom'
        ? 'bathroom'
        : t === 'kitchen'
          ? 'kitchen'
          : null;
const KIND_WORDS: Record<Kind, string> = {
  living: 'the living room',
  bedroom: 'a bedroom',
  bathroom: 'a bathroom',
  kitchen: 'the kitchen',
};

/**
 * The extended findings of one level (DS-053 items 5 and 9). `plan` is the whole plan; `analysis`
 * is the level's. Each rule runs on its own: one that throws gives `PL-CHECK-ERR` instead.
 */
export function extendedFindings(
  plan: PlanScene,
  levelId: string,
  analysis: PlanAnalysis,
): PlanFinding[] {
  const out: PlanFinding[] = [];
  const run = (id: ExtendedRuleId, fn: () => PlanFinding[]) => {
    try {
      out.push(...fn());
    } catch {
      out.push({
        rule_id: 'PL-CHECK-ERR',
        severity: 'info',
        basis: 'geometric',
        message: `The check ${id} could not run on this plan's shape. Check the walls and rooms.`,
        element_ids: [],
        source: null,
      });
    }
  };
  const closed = analysis.rooms.filter((g) => g.face !== null);
  run('PL-CIRC-01', () => circulationFindings(closed));
  const stepFree = stepFreeAsked(plan);
  run('PL-ACC-01', () => doorWidthFindings(analysis, closed, stepFree));
  run('PL-ACC-02', () => turningFindings(plan, levelId, closed, stepFree));
  return out;
}

/** PL-CIRC-01: the least width of a passage, between its inside faces. */
export function circulationFindings(rooms: readonly RoomGeom[]): PlanFinding[] {
  const rule = extendedRule('PL-CIRC-01');
  const out: PlanFinding[] = [];
  for (const g of rooms) {
    if (!isCirculationRoom(g.room)) continue;
    if (!Number.isFinite(g.least_width_mm)) throw new Error('passage width is not finite');
    if (g.least_width_mm + 1 >= rule.value) continue;
    out.push({
      rule_id: rule.id,
      severity: rule.severity,
      basis: rule.basis,
      message: `${g.room.name} is about ${mm(g.least_width_mm)} mm wide at its narrowest, under the ${mm(rule.value)} mm walking width Tatva assumes. Flag for professional review.`,
      element_ids: [g.room.id],
      source: rule.source,
    });
  }
  return out;
}

/** PL-ACC-01: for each of the living room, a bedroom, a bathroom and the kitchen, the best room of
 * that kind (the one whose narrowest door is widest) needs every door at the step-free width. */
export function doorWidthFindings(
  analysis: PlanAnalysis,
  rooms: readonly RoomGeom[],
  stepFree: boolean,
): PlanFinding[] {
  const rule = extendedRule('PL-ACC-01');
  const out: PlanFinding[] = [];
  const doorsOf = (roomId: string) =>
    analysis.openings.filter(
      (o) => o.wall && o.opening.kind !== 'window' && o.sides.includes(roomId),
    );
  for (const kind of ['living', 'bedroom', 'bathroom', 'kitchen'] as const) {
    const candidates = rooms
      .filter((g) => KIND_OF(g.room.type) === kind)
      .map((g) => {
        const doors = doorsOf(g.room.id);
        const narrow = doors.length
          ? doors.reduce((a, b) => (b.opening.width_mm < a.opening.width_mm ? b : a))
          : null;
        return { g, narrow };
      })
      .filter((c) => c.narrow !== null);
    if (!candidates.length) continue;
    const best = candidates.reduce((a, b) =>
      b.narrow!.opening.width_mm > a.narrow!.opening.width_mm ? b : a,
    );
    const w = best.narrow!.opening.width_mm;
    if (w >= rule.value) continue;
    out.push({
      rule_id: rule.id,
      severity: stepFree ? 'warning' : rule.severity,
      basis: rule.basis,
      message: `To reach ${KIND_WORDS[kind]} without steps, every door on the way should be at least ${mm(rule.value)} mm wide. The door to ${best.g.room.name} is ${mm(w)} mm. Advice only: flag for professional review.`,
      element_ids: [best.narrow!.opening.id, best.g.room.id],
      source: rule.source,
    });
  }
  return out;
}

/** PL-ACC-02: a turning circle in the living room and in at least one bathroom, after furniture. */
export function turningFindings(
  plan: PlanScene,
  levelId: string,
  rooms: readonly RoomGeom[],
  stepFree: boolean,
): PlanFinding[] {
  const rule = extendedRule('PL-ACC-02');
  const obstacles = plan.furniture
    .filter((f) => f.level_id === levelId && furnitureBlocksFloor(f))
    .map((f) => furnitureFootprint(f));
  const out: PlanFinding[] = [];
  for (const kind of ['living', 'bathroom'] as const) {
    const list = rooms.filter((g) => KIND_OF(g.room.type) === kind);
    if (!list.length) continue;
    if (list.some((g) => turningCircleFits(g, obstacles, rule.value))) continue;
    const biggest = list.reduce((a, b) => (b.net_area_mm2 > a.net_area_mm2 ? b : a));
    out.push({
      rule_id: rule.id,
      severity: stepFree ? 'warning' : rule.severity,
      basis: rule.basis,
      message: `${biggest.room.name} has no clear circle of ${mm(rule.value)} mm to turn a wheelchair${obstacles.length ? ' once the furniture is in' : ''}. Advice only: flag for professional review.`,
      element_ids: [biggest.room.id],
      source: rule.source,
    });
  }
  return out;
}

/** One room's light and air figures for the report (DS-053 item 6; not a finding). */
export interface RoomLightAir {
  room_id: string;
  room: string;
  level_id: string;
  floor_m2: number;
  glazed_m2: number;
  /** Glazed area over floor area, 0 to 1 (rounded to 3 places). */
  ratio: number;
  /** One eighth for habitable rooms and kitchens (`PL-WIN-01`), else null. */
  needed_ratio: number | null;
}

export function lightAirTable(levelId: string, analysis: PlanAnalysis): RoomLightAir[] {
  const out: RoomLightAir[] = [];
  for (const g of analysis.rooms) {
    if (g.face === null) continue;
    const glazed = analysis.openings
      .filter((o) => o.opening.kind === 'window' && o.sides.includes(g.room.id))
      .reduce((s, o) => s + o.opening.width_mm * o.opening.height_mm, 0);
    const floor = Math.max(0, g.net_area_mm2);
    out.push({
      room_id: g.room.id,
      room: g.room.name,
      level_id: levelId,
      floor_m2: Math.round(floor / 10_000) / 100,
      glazed_m2: Math.round(glazed / 10_000) / 100,
      ratio: floor > 0 ? Math.round((glazed / floor) * 1000) / 1000 : 0,
      needed_ratio:
        isHabitable(g.room.type) || g.room.type === 'kitchen' ? WINDOW_FLOOR_RATIO : null,
    });
  }
  return out;
}
