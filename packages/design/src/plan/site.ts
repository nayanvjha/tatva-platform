import {
  type Facing,
  isSimpleRing,
  PLAN_SITE_MAX_VERTICES,
  type PlanNorth,
  type PlanScene,
  PlanSite,
  type PlanSiteEdgeClass,
  type PlanSiteRuleSet,
  type PlanSource,
  ringArea2,
} from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import { PlanCommandError } from './errors';
import { FACING_NORTH_BEARING, planLength, provenance } from './model';
import { clipHalfPlane, dedupe, leftNormal, offsetRing, ringArea, unit } from './offset';
import {
  NATIONAL_RULE_SET,
  rowSource,
  SITE_RULES_VERSION,
  siteRuleSet,
  type SiteRuleParameter,
  type SiteRuleRow,
  type SiteRuleSetData,
} from './site-rules';

/**
 * The plot site (DS-018): the plot polygon, its road edges, which way it faces (only when the
 * person says), the rule set it is screened against, and the buildable envelope left after
 * setbacks. Pure and deterministic; no model, map or lookup is involved (D-DS-145 to D-DS-149).
 *
 * Conventions: corners are in the plan's own numbers (x right, y down the sheet) with a positive
 * shoelace area, so the plot's inside is on the left of each edge in those numbers
 * (`leftNormal`). Edge i runs from corner i to corner i + 1.
 */

/** Ends every site finding and every limit shown on screen (D-DS-148). */
export const SCREENING_NOTE = 'Screening only: confirm with your local authority.';

/** Where a person's own numbers are cited. */
export const YOUR_NUMBERS_SOURCE = 'Your numbers, typed in plot setup';

export type EdgeClassSource = 'auto' | 'user';

export interface SiteEdgeInfo {
  edge_index: number;
  length_mm: number;
  class: PlanSiteEdgeClass;
  class_source: EdgeClassSource;
  road_width_mm: number | null;
  /** True for the widest road (the first such edge on a tie). */
  main_road: boolean;
}

export function sitePoints(site: Pick<PlanSite, 'plot'>): Point[] {
  return site.plot.map((p) => ({ x: p.x_mm, y: p.y_mm }));
}

/** The plot's area in mm². */
export function siteArea(site: Pick<PlanSite, 'plot'>): number {
  return Math.abs(ringArea2(site.plot)) / 2;
}

export function siteEdgeLength(site: Pick<PlanSite, 'plot'>, i: number): number {
  const n = site.plot.length;
  const a = site.plot[i % n]!;
  const b = site.plot[(i + 1) % n]!;
  return Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
}

const mid = (site: Pick<PlanSite, 'plot'>, i: number): Point => {
  const n = site.plot.length;
  const a = site.plot[i]!;
  const b = site.plot[(i + 1) % n]!;
  return { x: (a.x_mm + b.x_mm) / 2, y: (a.y_mm + b.y_mm) / 2 };
};

/**
 * Edge classes (sub-task 5, D-DS-146). Road edges are front. Of the other edges, the one whose
 * midpoint is farthest from the main (widest) road's midpoint is rear (a Tatva rule). The rest are
 * sides. A corner plot's two roads are both front. With no road, every edge is a side until the
 * person sets a road or chooses classes. A person's choice (`class_override`) always wins.
 */
export function classifyEdges(site: PlanSite): SiteEdgeInfo[] {
  const n = site.plot.length;
  const road = new Map(site.road_edges.map((r) => [r.edge_index, r.road_width_mm.value_mm]));
  let main: number | null = null;
  for (const r of [...site.road_edges].sort((a, b) => a.edge_index - b.edge_index)) {
    if (main === null || r.road_width_mm.value_mm > road.get(main)!) main = r.edge_index;
  }
  let rear: number | null = null;
  if (main !== null) {
    const m = mid(site, main);
    let best = -1;
    for (let i = 0; i < n; i++) {
      if (road.has(i)) continue;
      const p = mid(site, i);
      const d = Math.hypot(p.x - m.x, p.y - m.y);
      if (d > best + 1e-6) {
        best = d;
        rear = i;
      }
    }
  }
  return site.edges.map((e, i) => {
    const auto: PlanSiteEdgeClass = road.has(i) ? 'front' : i === rear ? 'rear' : 'side';
    return {
      edge_index: i,
      length_mm: siteEdgeLength(site, i),
      class: e.class_override ?? auto,
      class_source: e.class_override ? 'user' : 'auto',
      road_width_mm: road.get(i) ?? null,
      main_road: i === main,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Making and tidying a site

/** A rectangle plot `width` by `depth` with its top edge (edge 0, y = 0) first. */
export function rectSite(width_mm: number, depth_mm: number, source: PlanSource): PlanSite {
  const w = Math.round(width_mm);
  const d = Math.round(depth_mm);
  return makeSite(
    [
      { x_mm: 0, y_mm: 0 },
      { x_mm: w, y_mm: 0 },
      { x_mm: w, y_mm: d },
      { x_mm: 0, y_mm: d },
    ],
    source,
  );
}

/** A site with the given corners, every edge's length from `source`, and nothing else set. */
export function makeSite(corners: { x_mm: number; y_mm: number }[], source: PlanSource): PlanSite {
  const plot = corners.map((p) => ({ x_mm: Math.round(p.x_mm), y_mm: Math.round(p.y_mm) }));
  const site: PlanSite = {
    plot,
    edges: plot.map((_, i) => ({
      length: provenance(source, Math.max(1, Math.round(siteEdgeLength({ plot }, i)))),
      class_override: null,
    })),
    road_edges: [],
    entrance_edge: null,
    rule_set: null,
  };
  return normaliseSite(site);
}

export interface TypedEdge {
  length_mm: number;
  /** The turn at the end of this edge, in degrees: positive turns right on screen. */
  turn_deg: number;
}

/**
 * A polygon from typed edges and turns (setup step 1): start at the top-left going right, walk
 * each typed edge and turn; the last edge closes the outline back to the start, and its length is
 * worked out (noted in its provenance). The typed edges keep `source`.
 */
export function siteFromTurns(edges: readonly TypedEdge[], source: PlanSource): PlanSite {
  if (edges.length < 2 || edges.length > PLAN_SITE_MAX_VERTICES - 1)
    throw new PlanCommandError(
      `Type 2 to ${PLAN_SITE_MAX_VERTICES - 1} edges; the last edge is worked out.`,
    );
  let x = 0;
  let y = 0;
  let h = 0;
  const pts = [{ x_mm: 0, y_mm: 0 }];
  for (const [i, e] of edges.entries()) {
    if (!(e.length_mm > 0)) throw new PlanCommandError(`Edge ${i + 1} needs a length.`);
    x += e.length_mm * Math.cos((h * Math.PI) / 180);
    y += e.length_mm * Math.sin((h * Math.PI) / 180);
    pts.push({ x_mm: Math.round(x), y_mm: Math.round(y) });
    h += e.turn_deg;
  }
  // The last typed point is where the closing edge starts; drop it if it is back at the start.
  const last = pts[pts.length - 1]!;
  if (Math.hypot(last.x_mm, last.y_mm) < 1) pts.pop();
  const site = makeSite(pts, source);
  const valid = PlanSite.safeParse(site);
  if (!valid.success)
    throw new PlanCommandError(
      'Those edges and turns do not make a plot outline that closes without crossing itself.',
    );
  return site;
}

/**
 * Tidies a site: whole millimetres, the smallest corner moved to (0, 0) along both axes, and the
 * corners turned to a positive area (road, entrance and edge entries follow their edges).
 */
export function normaliseSite(site: PlanSite): PlanSite {
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  const dx = Math.min(...xs);
  const dy = Math.min(...ys);
  let plot = site.plot.map((p) => ({
    x_mm: Math.round(p.x_mm - dx),
    y_mm: Math.round(p.y_mm - dy),
  }));
  if (ringArea2(plot) < 0) {
    const n = plot.length;
    // Reversed corners: new corner k is old corner n - 1 - k, so new edge k (k to k + 1) is old
    // edge n - 2 - k (mod n).
    plot = [...plot].reverse();
    const remap = (i: number) => (((n - 2 - i) % n) + n) % n;
    const edges = plot.map((_, k) => site.edges[remap(k)]!);
    const inverse = new Map(plot.map((_, k) => [remap(k), k]));
    return {
      ...site,
      plot,
      edges,
      road_edges: site.road_edges
        .map((r) => ({ ...r, edge_index: inverse.get(r.edge_index)! }))
        .sort((a, b) => a.edge_index - b.edge_index),
      entrance_edge: site.entrance_edge === null ? null : inverse.get(site.entrance_edge)!,
    };
  }
  return { ...site, plot };
}

/** A site from the PS-1 plot rectangle, offered on the setup screen ("convert"). */
export function siteFromPlot(plan: Pick<PlanScene, 'plot'>): PlanSite | null {
  if (!plan.plot) return null;
  const site = rectSite(plan.plot.width.value_mm, plan.plot.depth.value_mm, 'user');
  return {
    ...site,
    edges: site.edges.map((e, i) => ({
      ...e,
      length: i % 2 === 0 ? plan.plot!.width.provenance : plan.plot!.depth.provenance,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Facing: never guessed (sub-task 2, D-PS-12)

const COMPASS_8 = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
] as const;
const COMPASS_BEARING: Record<Facing, number> = { north: 0, east: 90, south: 180, west: 270 };
const norm360 = (d: number) => ((d % 360) + 360) % 360;

/** The direction an edge faces outwards, as a bearing on the sheet (clockwise from the top). */
export function edgeSheetBearing(site: Pick<PlanSite, 'plot'>, i: number): number {
  const n = site.plot.length;
  const a = site.plot[i]!;
  const b = site.plot[(i + 1) % n]!;
  const inward = leftNormal(unit({ x: b.x_mm - a.x_mm, y: b.y_mm - a.y_mm }));
  const out = { x: -inward.x, y: -inward.y };
  return norm360((Math.atan2(out.x, -out.y) * 180) / Math.PI);
}

export type SiteFacing =
  | { facing: Facing; label: (typeof COMPASS_8)[number]; bearing_deg: number }
  | { facing: null; reason: string };

/**
 * Which way the plot's entrance edge faces: worked out only from a north the person set and the
 * entrance edge the person chose. Anything missing gives null with the reason.
 */
export function siteFacing(plan: Pick<PlanScene, 'site' | 'north'>): SiteFacing {
  const site = plan.site;
  if (!site) return { facing: null, reason: 'Set up the plot first.' };
  if (site.entrance_edge === null)
    return { facing: null, reason: 'Choose the entrance edge to see which way the plot faces.' };
  if (!plan.north)
    return {
      facing: null,
      reason: 'Set north, or say which way the road side faces. Tatva never guesses it.',
    };
  const bearing = norm360(edgeSheetBearing(site, site.entrance_edge) - plan.north.bearing_deg);
  const four: Facing[] = ['north', 'east', 'south', 'west'];
  return {
    facing: four[Math.round(bearing / 90) % 4]!,
    label: COMPASS_8[Math.round(bearing / 45) % 8]!,
    bearing_deg: Math.round(bearing * 10) / 10,
  };
}

/** The north reference that makes edge `i` face `facing` (setup step 3, the person's answer). */
export function northForEdgeFacing(
  site: Pick<PlanSite, 'plot'>,
  i: number,
  facing: Facing,
): PlanNorth {
  const b = Math.round(norm360(edgeSheetBearing(site, i) - COMPASS_BEARING[facing]) * 1000) / 1000;
  return { bearing_deg: b >= 360 ? 0 : b, source: 'user', note: null };
}

/** The sheet-top `facing` a north bearing gives, when it is a quarter turn exactly; else null. */
export function facingForNorth(bearing_deg: number): Facing | null {
  for (const [f, b] of Object.entries(FACING_NORTH_BEARING) as [Facing, number][])
    if (Math.abs(norm360(bearing_deg - b + 180) - 180) < 0.01) return f;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Rule resolution (sub-task 4)

export type SiteLimitBasis = 'regulation' | 'guideline' | 'assumption';

export interface SiteLimit {
  /** mm for setbacks and height, per cent for coverage, a ratio for FAR, a count for floors. */
  value: number;
  basis: SiteLimitBasis;
  rule_id: string;
  /** Document, clause and the date it was read; or "your numbers". */
  source: string;
  url: string | null;
}

export interface SiteRuleAmbiguity {
  parameter: SiteRuleParameter;
  rows: { rule_id: string; value: number; source: string }[];
}

export interface ResolvedSiteRules {
  kind: 'none' | 'custom' | 'national' | 'city';
  title: string;
  version: string | null;
  setbacks: Record<PlanSiteEdgeClass, SiteLimit | null>;
  ground_coverage_pct: SiteLimit | null;
  far: SiteLimit | null;
  max_height_mm: SiteLimit | null;
  max_floors: SiteLimit | null;
  /** Two or more rows matched one parameter: that check is skipped until the person chooses. */
  ambiguities: SiteRuleAmbiguity[];
  /** Parameters with no matching row, and other plain notes. */
  notes: string[];
  /** Set when the chosen rule set is not shipped in this version (a city id Tatva does not have). */
  unavailable: string | null;
}

const NO_SETBACKS = { front: null, rear: null, side: null };

function typedSetbacks(s: { front: number; rear: number; side: number }) {
  const one = (k: PlanSiteEdgeClass, v: number): SiteLimit => ({
    value: v,
    basis: 'assumption',
    rule_id: `CUSTOM-SETBACK-${k.toUpperCase()}`,
    source: YOUR_NUMBERS_SOURCE,
    url: null,
  });
  return { front: one('front', s.front), rear: one('rear', s.rear), side: one('side', s.side) };
}

const inBand = (x: number, b: { min_exclusive: number | null; max_inclusive: number | null }) =>
  (b.min_exclusive === null || x > b.min_exclusive) &&
  (b.max_inclusive === null || x <= b.max_inclusive);

/** The main road's width in metres, or null with no road. */
function mainRoadM(site: PlanSite): number | null {
  if (!site.road_edges.length) return null;
  return Math.max(...site.road_edges.map((r) => r.road_width_mm.value_mm)) / 1_000;
}

function evaluate(
  row: SiteRuleRow,
  facts: Record<string, number | boolean | null>,
): boolean | 'unknown' {
  for (const t of row.condition.all) {
    const v = facts[t.field];
    if (v === undefined || v === null) return 'unknown';
    const x = t.value;
    const ok =
      t.op === 'eq'
        ? v === x
        : t.op === 'ne'
          ? v !== x
          : t.op === 'in'
            ? Array.isArray(x) && x.includes(v)
            : typeof v === 'number' && typeof x === 'number'
              ? t.op === 'lt'
                ? v < x
                : t.op === 'lte'
                  ? v <= x
                  : t.op === 'gt'
                    ? v > x
                    : v >= x
              : false;
    if (!ok) return false;
  }
  return true;
}

const SITE_PARAMETERS: SiteRuleParameter[] = [
  'setback_front_mm',
  'setback_rear_mm',
  'setback_side_mm',
  'ground_coverage_pct',
  'far',
  'max_height_mm',
  'max_floors',
];

const SETBACK_PARAMETERS: SiteRuleParameter[] = [
  'setback_front_mm',
  'setback_rear_mm',
  'setback_side_mm',
];

const PARAM_WORDS: Record<string, string> = {
  setback_front_mm: 'front setback',
  setback_rear_mm: 'rear setback',
  setback_side_mm: 'side setback',
  ground_coverage_pct: 'ground coverage',
  far: 'FAR',
  max_height_mm: 'height',
  max_floors: 'number of floors',
};

/** The rows of a rule set that apply to this plot, by parameter (residential plotted only). */
export function matchSiteRows(
  site: PlanSite,
  data: SiteRuleSetData,
): { matches: Map<SiteRuleParameter, SiteRuleRow[]>; unknown: SiteRuleRow[] } {
  const area_m2 = siteArea(site) / 1_000_000;
  const road_m = mainRoadM(site);
  const facts: Record<string, number | boolean | null> = {
    plot_area_m2: area_m2,
    road_width_m: road_m,
    abutting_road_sides: site.road_edges.length,
    corner_plot: site.road_edges.length >= 2,
  };
  const matches = new Map<SiteRuleParameter, SiteRuleRow[]>();
  const unknown: SiteRuleRow[] = [];
  for (const row of data.rows) {
    if (!SITE_PARAMETERS.includes(row.parameter)) continue;
    const a = row.applies_to;
    if (a.use !== 'residential_plotted' && a.use !== 'any') continue;
    if (!inBand(area_m2, a.plot_area_m2)) continue;
    const roadOpen = a.road_width_m.min_exclusive === null && a.road_width_m.max_inclusive === null;
    if (!roadOpen && (road_m === null || !inBand(road_m, a.road_width_m))) continue;
    const ok = evaluate(row, facts);
    if (ok === 'unknown') {
      unknown.push(row);
      continue;
    }
    if (!ok) continue;
    matches.set(row.parameter, [...(matches.get(row.parameter) ?? []), row]);
  }
  return { matches, unknown };
}

function rowLimit(row: SiteRuleRow): SiteLimit {
  const value =
    row.parameter === 'far' && row.unit === 'percent_of_plot_area' ? row.value / 100 : row.value;
  return {
    value,
    basis: row.jurisdiction.legal_force === 'advisory_model' ? 'guideline' : 'regulation',
    rule_id: row.rule_id,
    source:
      rowSource(row) +
      (row.jurisdiction.legal_force === 'advisory_model'
        ? ' (national guidance, not your local rule)'
        : ''),
    url: row.url,
  };
}

/**
 * Works out the limits that apply to a site (sub-task 4, D-DS-147). `data` overrides the rule set
 * data looked up from `site.rule_set` (tests pass their own). Two matching rows for one parameter
 * are reported as an ambiguity and that limit stays unset: Tatva never picks between them.
 */
export function resolveSiteRules(site: PlanSite, data?: SiteRuleSetData | null): ResolvedSiteRules {
  const rs: PlanSiteRuleSet | null = site.rule_set;
  const base: ResolvedSiteRules = {
    kind: 'none',
    title: 'No rule set chosen',
    version: null,
    setbacks: { ...NO_SETBACKS },
    ground_coverage_pct: null,
    far: null,
    max_height_mm: null,
    max_floors: null,
    ambiguities: [],
    notes: [],
    unavailable: null,
  };
  if (!rs) return base;
  if (rs.kind === 'custom') {
    const typed = (value: number | null, id: string): SiteLimit | null =>
      value === null
        ? null
        : { value, basis: 'assumption', rule_id: id, source: YOUR_NUMBERS_SOURCE, url: null };
    return {
      ...base,
      kind: 'custom',
      title: 'Your numbers',
      setbacks: typedSetbacks(rs.setbacks_mm),
      ground_coverage_pct: typed(rs.ground_coverage_pct, 'CUSTOM-COVERAGE'),
      far: typed(rs.far, 'CUSTOM-FAR'),
      max_height_mm: typed(rs.max_height_mm, 'CUSTOM-HEIGHT'),
      max_floors: typed(rs.max_floors, 'CUSTOM-FLOORS'),
    };
  }
  const set = data ?? siteRuleSet(rs.id);
  const out: ResolvedSiteRules = {
    ...base,
    kind: rs.kind,
    title: set?.title ?? rs.id,
    version: rs.version,
    setbacks: rs.kind === 'national' ? typedSetbacks(rs.setbacks_mm) : { ...NO_SETBACKS },
  };
  if (!set || set.kind !== rs.kind) {
    out.unavailable =
      rs.kind === 'city'
        ? 'No verified rules for this city in this version of Tatva, so the plot limits are not checked.'
        : 'This rule set is not in this version of Tatva, so the plot limits are not checked.';
    return out;
  }
  const { matches, unknown } = matchSiteRows(site, set);
  const pick = (p: SiteRuleParameter): SiteLimit | null => {
    const rows = matches.get(p) ?? [];
    if (rows.length > 1) {
      out.ambiguities.push({
        parameter: p,
        rows: rows.map((r) => ({ rule_id: r.rule_id, value: r.value, source: rowSource(r) })),
      });
      return null;
    }
    return rows[0] ? rowLimit(rows[0]) : null;
  };
  if (rs.kind === 'city') {
    out.setbacks = {
      front: pick('setback_front_mm'),
      rear: pick('setback_rear_mm'),
      side: pick('setback_side_mm'),
    };
  }
  out.ground_coverage_pct = pick('ground_coverage_pct');
  out.far = pick('far');
  out.max_height_mm = pick('max_height_mm');
  out.max_floors = pick('max_floors');
  const area = Math.round(siteArea(site) / 1_000_000).toLocaleString('en-IN');
  // BF-197 (D-BF-1973): a city set gives setbacks too; say which edges it leaves unchecked.
  const noted: SiteRuleParameter[] =
    rs.kind === 'city'
      ? ['ground_coverage_pct', 'far', 'max_height_mm', ...SETBACK_PARAMETERS]
      : ['ground_coverage_pct', 'far', 'max_height_mm'];
  for (const p of noted) {
    if (!matches.has(p))
      out.notes.push(`No ${set.title} row covers the ${PARAM_WORDS[p]} of a ${area} m² plot.`);
  }
  for (const row of unknown)
    out.notes.push(`${row.rule_id} needs facts Tatva does not have yet, so it is not used.`);
  return out;
}

/** True when the plan chose a shipped rule set from an older `SITE_RULES_VERSION`. */
export function ruleSetIsOld(rs: PlanSiteRuleSet | null): boolean {
  return !!rs && rs.kind !== 'custom' && rs.version !== SITE_RULES_VERSION;
}

/** True when a rule set's sources are past their re-read date on `asOfIso` (YYYY-MM-DD). */
export function ruleSetIsDue(data: SiteRuleSetData, asOfIso: string): boolean {
  return data.review_due !== '' && asOfIso > data.review_due;
}

/** A national guidance rule set at the current version with the typed setbacks. */
export function nationalRuleSet(setbacks_mm: {
  front: number;
  rear: number;
  side: number;
}): PlanSiteRuleSet {
  return {
    kind: 'national',
    id: NATIONAL_RULE_SET.id,
    version: SITE_RULES_VERSION,
    setbacks_mm,
  };
}

// ---------------------------------------------------------------------------------------------
// Buildable envelope (sub-task 6)

export interface EnvelopeEdge extends SiteEdgeInfo {
  setback_mm: number;
  rule_id: string | null;
  source: string | null;
}

export interface EnvelopeRect {
  x_mm: number;
  y_mm: number;
  width_mm: number;
  depth_mm: number;
}

export type SiteEnvelope =
  | {
      ok: true;
      polygon: Point[];
      area_mm2: number;
      edges: EnvelopeEdge[];
      /** Set when the envelope is an axis-aligned rectangle. */
      rectangle: EnvelopeRect | null;
    }
  | { ok: false; reason: string; edges: EnvelopeEdge[] };

export const COLLAPSED_ENVELOPE = 'The setbacks leave no buildable area on this plot';

const fmtM = (mm: number) =>
  `${(mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} m`;

/** "front 3 m, rear 1.5 m, side 1 m". */
export function setbackList(edges: readonly EnvelopeEdge[]): string {
  const seen = new Map<PlanSiteEdgeClass, number>();
  for (const e of edges) if (!seen.has(e.class)) seen.set(e.class, e.setback_mm);
  return (['front', 'rear', 'side'] as const)
    .filter((k) => seen.has(k))
    .map((k) => `${k} ${fmtM(seen.get(k)!)}`)
    .join(', ');
}

function segDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Distance from a point to a closed ring's boundary. */
export function ringDistance(p: Point, ring: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++)
    best = Math.min(best, segDistance(p, ring[i]!, ring[(i + 1) % ring.length]!));
  return best;
}

/** True when `p` is inside the ring or within `slack` mm of its boundary. */
export function insideWithSlack(p: Point, ring: readonly Point[], slack: number): boolean {
  return pointInPolygon(p, ring) || ringDistance(p, ring) <= slack;
}

function isConvex(pts: readonly Point[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const c = pts[(i + 2) % n]!;
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < -1e-9) return false;
  }
  return true;
}

function rectOf(poly: readonly Point[]): EnvelopeRect | null {
  if (poly.length !== 4) return null;
  const xs = [...new Set(poly.map((p) => Math.round(p.x)))];
  const ys = [...new Set(poly.map((p) => Math.round(p.y)))];
  const near = (v: number, set: number[]) => set.some((s) => Math.abs(v - s) < 0.5);
  if (xs.length !== 2 || ys.length !== 2) return null;
  if (!poly.every((p) => near(p.x, xs) && near(p.y, ys))) return null;
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return {
    x_mm: x0,
    y_mm: y0,
    width_mm: Math.max(...xs) - x0,
    depth_mm: Math.max(...ys) - y0,
  };
}

/**
 * The buildable envelope (sub-task 6, D-DS-146): each plot edge moved inwards by its setback,
 * neighbours joined, with DS-014's polygon code (no new library):
 * - a convex plot is cut by one inward half-plane per edge (`clipHalfPlane`), which also drops
 *   edges that vanish under large setbacks;
 * - any other plot uses `offsetRing` (DS-014's offset and mitre join), and the result is kept
 *   only if it is simple, keeps its winding, and every corner is at least its setback from every
 *   plot edge; otherwise it is refused with a plain reason (no partial envelope is drawn).
 * Setbacks with no limit (no rule set, or an ambiguous row) count as 0.
 */
export function buildableEnvelope(site: PlanSite, rules?: ResolvedSiteRules): SiteEnvelope {
  const r = rules ?? resolveSiteRules(site);
  const edges: EnvelopeEdge[] = classifyEdges(site).map((e) => {
    const lim = r.setbacks[e.class];
    return {
      ...e,
      setback_mm: lim?.value ?? 0,
      rule_id: lim?.rule_id ?? null,
      source: lim?.source ?? null,
    };
  });
  const pts = sitePoints(site);
  const fail = (reason: string): SiteEnvelope => ({ ok: false, reason, edges });
  const collapsed = () => fail(`${COLLAPSED_ENVELOPE} (setbacks: ${setbackList(edges)}).`);
  let poly: Point[];
  if (edges.every((e) => e.setback_mm === 0)) poly = pts;
  else if (isConvex(pts)) {
    poly = pts;
    for (let i = 0; i < pts.length && poly.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const nrm = leftNormal(unit({ x: b.x - a.x, y: b.y - a.y }));
      const s = edges[i]!.setback_mm;
      poly = clipHalfPlane(poly, { x: a.x + nrm.x * s, y: a.y + nrm.y * s }, nrm);
    }
    poly = dedupe(poly, 0.5);
  } else {
    poly = offsetRing(
      pts,
      edges.map((e) => e.setback_mm),
      'left',
    );
    const xy = poly.map((p) => ({ x_mm: p.x, y_mm: p.y }));
    if (poly.length < 3 || ringArea(poly) <= 0) return collapsed();
    const valid =
      isSimpleRing(xy) &&
      poly.every((p) => pointInPolygon(p, pts)) &&
      poly.every((p) =>
        edges.every(
          (e, j) => segDistance(p, pts[j]!, pts[(j + 1) % pts.length]!) >= e.setback_mm - 1,
        ),
      );
    if (!valid)
      return fail(
        `These setbacks (${setbackList(edges)}) are too large for this plot shape to work out a buildable area.`,
      );
  }
  const area = poly.length >= 3 ? Math.abs(ringArea(poly)) : 0;
  if (area < 1_000_000) return collapsed();
  return { ok: true, polygon: poly, area_mm2: area, edges, rectangle: rectOf(poly) };
}

// ---------------------------------------------------------------------------------------------
// Commands (sub-task 11)

export type SiteCommand =
  | { type: 'set_site'; site: PlanSite }
  | {
      type: 'update_site_edge';
      edge_index: number;
      /** New length; the edge's end corner moves along the edge. */
      length_mm?: number;
      /** New direction on the sheet, degrees clockwise from the sheet's x axis. */
      angle_deg?: number;
      source: PlanSource;
    }
  | { type: 'set_road_edge'; edge_index: number; road_width_mm: number; source: PlanSource }
  | { type: 'clear_road_edge'; edge_index: number }
  | { type: 'set_entrance_edge'; edge_index: number | null }
  | { type: 'set_site_edge_class'; edge_index: number; class: PlanSiteEdgeClass | null }
  | { type: 'set_north'; north: PlanNorth | null }
  | { type: 'set_rule_set'; rule_set: PlanSiteRuleSet | null }
  | { type: 'clear_site' };

export const SITE_COMMAND_TYPES = new Set<SiteCommand['type']>([
  'set_site',
  'update_site_edge',
  'set_road_edge',
  'clear_road_edge',
  'set_entrance_edge',
  'set_site_edge_class',
  'set_north',
  'set_rule_set',
  'clear_site',
]);

function checked(site: PlanSite): PlanSite {
  const r = PlanSite.safeParse(site);
  if (!r.success) {
    const msg = r.error.issues[0]?.message ?? 'That plot is not valid.';
    throw new PlanCommandError(
      msg === 'The plot outline crosses itself'
        ? 'That would make the plot outline cross itself.'
        : `${msg}.`,
    );
  }
  return r.data;
}

function needSite(plan: PlanScene): PlanSite {
  if (!plan.site) throw new PlanCommandError('Set up the plot first.');
  return plan.site;
}

function edgeIndex(site: PlanSite, i: number): number {
  if (!Number.isInteger(i) || i < 0 || i >= site.plot.length)
    throw new PlanCommandError(`The plot has no edge ${i + 1}.`);
  return i;
}

/** Every site command. Each is one undo step; none marks a plan as edited (as `set_plot`). */
export function applySiteCommand(plan: PlanScene, c: SiteCommand): PlanScene {
  switch (c.type) {
    case 'set_site':
      return { ...plan, site: checked(normaliseSite(c.site)) };
    case 'clear_site': {
      const { site: _drop, ...rest } = plan;
      return rest;
    }
    case 'update_site_edge': {
      const site = needSite(plan);
      const i = edgeIndex(site, c.edge_index);
      const n = site.plot.length;
      const a = site.plot[i]!;
      const b = site.plot[(i + 1) % n]!;
      const len = c.length_mm ?? siteEdgeLength(site, i);
      if (!(len >= 100)) throw new PlanCommandError('An edge must be at least 100 mm.');
      const ang = c.angle_deg ?? (Math.atan2(b.y_mm - a.y_mm, b.x_mm - a.x_mm) * 180) / Math.PI;
      const nb = {
        x_mm: Math.round(a.x_mm + len * Math.cos((ang * Math.PI) / 180)),
        y_mm: Math.round(a.y_mm + len * Math.sin((ang * Math.PI) / 180)),
      };
      const plot = site.plot.map((p, k) => (k === (i + 1) % n ? nb : p));
      const next = (i + 1) % n;
      const edges = site.edges.map((e, k) =>
        k === i
          ? { ...e, length: provenance(c.source, Math.round(len)) }
          : k === next
            ? {
                ...e,
                length: provenance(c.source, Math.max(1, Math.round(siteEdgeLength({ plot }, k))), {
                  note: `Changed when edge ${i + 1} was edited`,
                }),
              }
            : e,
      );
      return { ...plan, site: checked(normaliseSite({ ...site, plot, edges })) };
    }
    case 'set_road_edge': {
      const site = needSite(plan);
      const i = edgeIndex(site, c.edge_index);
      const road = { edge_index: i, road_width_mm: planLength(c.road_width_mm, c.source) };
      const road_edges = [...site.road_edges.filter((r) => r.edge_index !== i), road].sort(
        (x, y) => x.edge_index - y.edge_index,
      );
      return { ...plan, site: checked({ ...site, road_edges }) };
    }
    case 'clear_road_edge': {
      const site = needSite(plan);
      return {
        ...plan,
        site: { ...site, road_edges: site.road_edges.filter((r) => r.edge_index !== c.edge_index) },
      };
    }
    case 'set_entrance_edge': {
      const site = needSite(plan);
      if (c.edge_index !== null) edgeIndex(site, c.edge_index);
      return { ...plan, site: { ...site, entrance_edge: c.edge_index } };
    }
    case 'set_site_edge_class': {
      const site = needSite(plan);
      const i = edgeIndex(site, c.edge_index);
      return {
        ...plan,
        site: {
          ...site,
          edges: site.edges.map((e, k) => (k === i ? { ...e, class_override: c.class } : e)),
        },
      };
    }
    case 'set_north': {
      // BF-191 (D-BF-1913, changes D-DS-145): north and facing are kept apart. A facing the
      // person stated is never cleared or rewritten by north; a stored north wins over the facing
      // for Vastu zones, and PL-NORTH-01 says when the two disagree. With no facing yet, a north
      // on a quarter turn still fills the sheet-top facing, as before. Clearing north leaves the
      // facing as it was.
      if (c.north === null) return { ...plan, north: null };
      if (!(c.north.bearing_deg >= 0 && c.north.bearing_deg < 360))
        throw new PlanCommandError('North must be 0 to 359 degrees.');
      return {
        ...plan,
        north: c.north,
        facing: plan.facing ?? facingForNorth(c.north.bearing_deg),
      };
    }
    case 'set_rule_set': {
      const site = needSite(plan);
      return { ...plan, site: checked({ ...site, rule_set: c.rule_set }) };
    }
  }
}
