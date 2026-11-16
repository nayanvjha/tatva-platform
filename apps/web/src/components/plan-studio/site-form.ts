import type {
  Facing,
  PlanNorth,
  PlanSite,
  PlanSiteEdgeClass,
  PlanSiteRuleSet,
} from '@tatva/contracts';
import {
  CITY_RULE_SETS,
  classifyEdges,
  makeSite,
  nationalRuleSet,
  normaliseSite,
  northForEdgeFacing,
  planLength,
  rectSite,
  siteEdgeLength,
  siteFromTurns,
  SITE_RULES_VERSION,
} from '@tatva/design';
import { PlanSite as PlanSiteSchema } from '@tatva/contracts';
import { len, parseTypedLength, parseAngle, type Units } from './format';

/**
 * The plot setup form (DS-018 sub-task 12) as plain data, so its rules are tested without a
 * screen: what the person typed, and how it becomes a `PlanSite` and a north reference. Nothing
 * here guesses orientation: north is set only from the person's answer.
 */

export type ShapeMode = 'rectangle' | 'turns' | 'corners';
export type RulesMode = 'skip' | 'custom' | 'national' | 'city';
export type OrientationMode = 'unknown' | 'road' | 'north';

export interface SiteForm {
  shape: ShapeMode;
  width: string;
  depth: string;
  /** Typed edges and the turn at the end of each; the last edge is worked out. */
  turns: { length: string; turn: string }[];
  /** Corners as typed lengths from the top-left. */
  corners: { x: string; y: string }[];
  /** Road width text by edge index. */
  roads: Record<number, string>;
  entrance: number | null;
  overrides: Record<number, PlanSiteEdgeClass | null>;
  orientation: OrientationMode;
  roadFacing: Facing | null;
  northDeg: string;
  rules: RulesMode;
  cityId: string;
  front: string;
  rear: string;
  side: string;
  coverage: string;
  far: string;
  height: string;
  floors: string;
}

export function emptySiteForm(units: Units): SiteForm {
  const m = (metres: number, feet: number) => (units === 'metric' ? `${metres} m` : `${feet} ft`);
  return {
    shape: 'rectangle',
    width: m(9, 30),
    depth: m(12, 40),
    turns: [
      { length: m(9, 30), turn: '90' },
      { length: m(12, 40), turn: '90' },
      { length: m(9, 30), turn: '90' },
    ],
    corners: [
      { x: '0', y: '0' },
      { x: m(9, 30), y: '0' },
      { x: m(9, 30), y: m(12, 40) },
      { x: '0', y: m(12, 40) },
    ],
    roads: {},
    entrance: null,
    overrides: {},
    orientation: 'unknown',
    roadFacing: null,
    northDeg: '',
    rules: 'skip',
    cityId: '',
    front: '',
    rear: '',
    side: '',
    coverage: '',
    far: '',
    height: '',
    floors: '',
  };
}

/** A form that edits an existing site (corners mode, or rectangle when it is one). */
export function formFromSite(site: PlanSite, north: PlanNorth | null, units: Units): SiteForm {
  const f = emptySiteForm(units);
  const t = (mm: number) =>
    mm === 0 ? '0' : units === 'metric' ? `${mm / 1000} m` : len(mm, units);
  const p = site.plot;
  const isRect =
    p.length === 4 &&
    p[0]!.x_mm === 0 &&
    p[0]!.y_mm === 0 &&
    p[1]!.y_mm === 0 &&
    p[2]!.x_mm === p[1]!.x_mm &&
    p[3]!.x_mm === 0 &&
    p[3]!.y_mm === p[2]!.y_mm;
  const rs = site.rule_set;
  return {
    ...f,
    shape: isRect ? 'rectangle' : 'corners',
    width: isRect ? t(p[1]!.x_mm) : f.width,
    depth: isRect ? t(p[2]!.y_mm) : f.depth,
    corners: p.map((c) => ({ x: t(c.x_mm), y: t(c.y_mm) })),
    roads: Object.fromEntries(
      site.road_edges.map((r) => [r.edge_index, t(r.road_width_mm.value_mm)]),
    ),
    entrance: site.entrance_edge,
    overrides: Object.fromEntries(site.edges.map((e, i) => [i, e.class_override])),
    orientation: north ? 'north' : 'unknown',
    northDeg: north ? String(north.bearing_deg) : '',
    rules: rs ? rs.kind : 'skip',
    cityId: rs?.kind === 'city' ? rs.id : '',
    front: rs && rs.kind !== 'city' ? t(rs.setbacks_mm.front) : '',
    rear: rs && rs.kind !== 'city' ? t(rs.setbacks_mm.rear) : '',
    side: rs && rs.kind !== 'city' ? t(rs.setbacks_mm.side) : '',
    coverage:
      rs?.kind === 'custom' && rs.ground_coverage_pct !== null
        ? String(rs.ground_coverage_pct)
        : '',
    far: rs?.kind === 'custom' && rs.far !== null ? String(rs.far) : '',
    height: rs?.kind === 'custom' && rs.max_height_mm !== null ? t(rs.max_height_mm) : '',
    floors: rs?.kind === 'custom' && rs.max_floors !== null ? String(rs.max_floors) : '',
  };
}

export type FormResult<T> = { ok: true; value: T } | { ok: false; field: string; error: string };

const LENGTH_HELP = 'Type a length such as 9 m, 30 ft or 9000.';

/** Step 1: the plot outline alone. */
export function shapeFromForm(f: SiteForm, units: Units): FormResult<PlanSite> {
  const L = (text: string) => parseTypedLength(text, units);
  try {
    if (f.shape === 'rectangle') {
      const w = L(f.width);
      const d = L(f.depth);
      if (!w || w < 1_000) return { ok: false, field: 'width', error: LENGTH_HELP };
      if (!d || d < 1_000) return { ok: false, field: 'depth', error: LENGTH_HELP };
      return { ok: true, value: rectSite(w, d, 'user') };
    }
    if (f.shape === 'turns') {
      const edges = [];
      for (const [i, e] of f.turns.entries()) {
        const l = L(e.length);
        const a = parseAngle(e.turn);
        if (!l || l < 100) return { ok: false, field: `turn-length-${i}`, error: LENGTH_HELP };
        if (a === null || a <= -180 || a >= 180)
          return {
            ok: false,
            field: `turn-angle-${i}`,
            error: 'Type a turn from -179 to 179 degrees.',
          };
        edges.push({ length_mm: l, turn_deg: a });
      }
      return { ok: true, value: siteFromTurns(edges, 'user') };
    }
    const corners = [];
    for (const [i, c] of f.corners.entries()) {
      const x = c.x.trim() === '0' ? 0 : L(c.x);
      const y = c.y.trim() === '0' ? 0 : L(c.y);
      if (x === null) return { ok: false, field: `corner-x-${i}`, error: LENGTH_HELP };
      if (y === null) return { ok: false, field: `corner-y-${i}`, error: LENGTH_HELP };
      corners.push({ x_mm: x, y_mm: y });
    }
    const site = makeSite(corners, 'user');
    const r = PlanSiteSchema.safeParse(site);
    if (!r.success)
      return {
        ok: false,
        field: 'corners',
        error: `${r.error.issues[0]?.message ?? 'Check the corners'}.`,
      };
    return { ok: true, value: site };
  } catch (e) {
    return {
      ok: false,
      field: f.shape,
      error: e instanceof Error ? e.message : 'Check the shape.',
    };
  }
}

/** Steps 1 to 4 together: the site with roads, entrance, classes and rules, and the north. */
export function siteFromForm(
  f: SiteForm,
  units: Units,
): FormResult<{ site: PlanSite; north: PlanNorth | null }> {
  const shape = shapeFromForm(f, units);
  if (!shape.ok) return shape;
  const n = shape.value.plot.length;
  const road_edges = [];
  for (const [k, text] of Object.entries(f.roads)) {
    const i = Number(k);
    if (i >= n) continue;
    const w = parseTypedLength(text, units);
    if (!w || w < 1_000 || w > 100_000)
      return { ok: false, field: `road-${i}`, error: 'Type the road width, 1 m to 100 m.' };
    road_edges.push({ edge_index: i, road_width_mm: planLength(w, 'user') });
  }
  const setback = (text: string, field: string): FormResult<number> => {
    if (!text.trim()) return { ok: true, value: 0 };
    const v = text.trim() === '0' ? 0 : parseTypedLength(text, units);
    if (v === null || v < 0 || v > 50_000)
      return { ok: false, field, error: 'Type a setback from 0 to 50 m.' };
    return { ok: true, value: v };
  };
  let rule_set: PlanSiteRuleSet | null = null;
  if (f.rules === 'custom' || f.rules === 'national') {
    const fr = setback(f.front, 'front');
    const re = setback(f.rear, 'rear');
    const si = setback(f.side, 'side');
    for (const r of [fr, re, si]) if (!r.ok) return r;
    const setbacks_mm = {
      front: (fr as { value: number }).value,
      rear: (re as { value: number }).value,
      side: (si as { value: number }).value,
    };
    if (f.rules === 'national') rule_set = nationalRuleSet(setbacks_mm);
    else {
      const num = (text: string, lo: number, hi: number, field: string, what: string) => {
        if (!text.trim()) return { ok: true as const, value: null };
        const v = Number(text.replace(/%/g, '').trim());
        if (!Number.isFinite(v) || v < lo || v > hi)
          return {
            ok: false as const,
            field,
            error: `Type ${what} from ${lo} to ${hi}, or leave it empty.`,
          };
        return { ok: true as const, value: v };
      };
      const cov = num(f.coverage, 0, 100, 'coverage', 'a coverage');
      if (!cov.ok) return cov;
      const far = num(f.far, 0, 10, 'far', 'a FAR');
      if (!far.ok) return far;
      const floors = num(f.floors, 1, 20, 'floors', 'a number of floors');
      if (!floors.ok) return floors;
      let height: number | null = null;
      if (f.height.trim()) {
        height = parseTypedLength(f.height, units);
        if (!height || height < 1_000 || height > 100_000)
          return {
            ok: false,
            field: 'height',
            error: 'Type a height from 1 m to 100 m, or leave it empty.',
          };
      }
      rule_set = {
        kind: 'custom',
        setbacks_mm,
        ground_coverage_pct: cov.value,
        far: far.value,
        max_height_mm: height,
        max_floors: floors.value === null ? null : Math.round(floors.value),
      };
    }
  } else if (f.rules === 'city') {
    // BF-197: only a shipped, verified city set may be chosen; its own rows give the setbacks.
    const set = CITY_RULE_SETS.find((c) => c.id === f.cityId);
    if (!set) return { ok: false, field: 'rules', error: 'No verified rules for this city yet.' };
    rule_set = { kind: 'city', id: set.id, version: SITE_RULES_VERSION };
  }
  const site = normaliseSite({
    ...shape.value,
    road_edges: road_edges.sort((a, b) => a.edge_index - b.edge_index),
    entrance_edge: f.entrance !== null && f.entrance < n ? f.entrance : null,
    edges: shape.value.edges.map((e, i) => ({ ...e, class_override: f.overrides[i] ?? null })),
    rule_set,
  });
  const valid = PlanSiteSchema.safeParse(site);
  if (!valid.success)
    return {
      ok: false,
      field: 'site',
      error: `${valid.error.issues[0]?.message ?? 'Check the plot'}.`,
    };
  let north: PlanNorth | null = null;
  if (f.orientation === 'north') {
    const deg = parseAngle(f.northDeg);
    if (deg === null || deg < 0 || deg >= 360)
      return { ok: false, field: 'north', error: 'Type north as 0 to 359 degrees.' };
    north = { bearing_deg: deg, source: 'user', note: null };
  } else if (f.orientation === 'road') {
    const edge = orientationEdge(site);
    if (edge === null)
      return { ok: false, field: 'orientation', error: 'Mark a road or the entrance edge first.' };
    if (!f.roadFacing)
      return { ok: false, field: 'orientation', error: 'Choose which way the road side faces.' };
    north = northForEdgeFacing(site, edge, f.roadFacing);
  }
  return { ok: true, value: { site, north } };
}

/** The edge the orientation answer is about: the entrance edge, else the main road. */
export function orientationEdge(site: PlanSite): number | null {
  if (site.entrance_edge !== null) return site.entrance_edge;
  const main = classifyEdges(site).find((e) => e.main_road);
  return main ? main.edge_index : null;
}

/** "Edge 2: 12 m, right side" for lists (the keyboard alternative to clicking the drawing). */
export function edgeLabel(site: PlanSite, i: number, units: Units): string {
  const a = site.plot[i]!;
  const b = site.plot[(i + 1) % site.plot.length]!;
  const mx = (a.x_mm + b.x_mm) / 2;
  const my = (a.y_mm + b.y_mm) / 2;
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const where =
    Math.abs(my - cy) * (Math.max(...xs) - Math.min(...xs)) >=
    Math.abs(mx - cx) * (Math.max(...ys) - Math.min(...ys))
      ? my < cy
        ? 'top'
        : 'bottom'
      : mx < cx
        ? 'left side'
        : 'right side';
  return `Edge ${i + 1}: ${len(siteEdgeLength(site, i), units)}, ${where}`;
}
