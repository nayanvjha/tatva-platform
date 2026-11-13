import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { polygonCentroid } from '../analyse';
import { clipHalfPlane, ringArea } from '../offset';
import { buildableEnvelope, sitePoints } from '../site';
import { northAxes } from './north';
import { type Zone, ZONES } from './types';

/**
 * BF-191 zones (sub-tasks 6 and 7). The area is turned into a north-up frame by the bearing, its
 * bounding box in that frame is split into thirds each way, and the nine cells are named
 * `nw n ne / w centre e / sw s se` (D-BF-1902: the 3 by 3 grid matches the centre of the classical
 * 81-square plan). The zoning method sits behind `VastuZoningMethod` (`grid3x3` by default) so a
 * later finding can add another (D-BF-1914). Pure: same input, same zones.
 */

/** Which area the grid was drawn on. */
export type VastuAreaKind = 'site_buildable' | 'site_plot' | 'plot' | 'plan_box';

export interface VastuArea {
  kind: VastuAreaKind;
  polygon: Point[];
}

export interface ZoneGrid {
  method: 'grid3x3';
  bearing_deg: number;
  area_kind: VastuAreaKind;
  /** Unit vectors of true north and east on the sheet (x right, y down). */
  n: Point;
  e: Point;
  /** The two cut lines across (east coordinate) and up (north coordinate), mm. */
  e_cuts: [number, number];
  n_cuts: [number, number];
  /** The box in the north-up frame. */
  e_range: [number, number];
  n_range: [number, number];
  /** Each cell as a sheet polygon (for drawing the grid; the outer cells are bounded here). */
  cells: Record<Zone, Point[]>;
}

/** The share of a room's area in each zone; the shares sum to 1. */
export type ZoneShares = Record<Zone, number>;

/** A zoning method (D-BF-1914). */
export interface VastuZoningMethod {
  id: 'grid3x3';
  grid(area: VastuArea, bearing_deg: number): ZoneGrid | null;
  zoneOfPoint(grid: ZoneGrid, p: Point): Zone;
  shares(grid: ZoneGrid, polygon: readonly Point[]): ZoneShares | null;
}

const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;

/** Least size of the grid box, mm: anything smaller has no zones (`no_area`). */
export const ZONE_GRID_MIN_MM = 1;

/** The area the grid is drawn on: the site's buildable polygon, else the site plot, else the plot
 * rectangle (or outline), else the box of the plan's nodes; null with none of them. */
export function vastuArea(plan: Pick<PlanScene, 'site' | 'plot' | 'nodes'>): VastuArea | null {
  if (plan.site) {
    const env = buildableEnvelope(plan.site);
    if (env.ok && env.polygon.length >= 3) return { kind: 'site_buildable', polygon: env.polygon };
    return { kind: 'site_plot', polygon: sitePoints(plan.site) };
  }
  if (plan.plot) {
    const o = plan.plot.outline;
    if (o && o.length >= 3)
      return { kind: 'plot', polygon: o.map((p) => ({ x: p.x_mm, y: p.y_mm })) };
    const w = plan.plot.width.value_mm;
    const d = plan.plot.depth.value_mm;
    return {
      kind: 'plot',
      polygon: [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: d },
        { x: 0, y: d },
      ],
    };
  }
  if (!plan.nodes.length) return null;
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return {
    kind: 'plan_box',
    polygon: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
  };
}

/** Row (0 north, 1 middle, 2 south) and column (0 west, 1 middle, 2 east) to a zone. */
const CELL: readonly (readonly Zone[])[] = [
  ['nw', 'n', 'ne'],
  ['w', 'centre', 'e'],
  ['sw', 's', 'se'],
];

function colOf(g: ZoneGrid, ev: number): number {
  return ev < g.e_cuts[0] ? 0 : ev < g.e_cuts[1] ? 1 : 2;
}
function rowOf(g: ZoneGrid, nv: number): number {
  return nv >= g.n_cuts[1] ? 0 : nv >= g.n_cuts[0] ? 1 : 2;
}

const at = (n: Point, e: Point, ev: number, nv: number): Point => ({
  x: e.x * ev + n.x * nv,
  y: e.y * ev + n.y * nv,
});

export function zoneGrid(area: VastuArea, bearing_deg: number): ZoneGrid | null {
  if (area.polygon.length < 3) return null;
  const { n, e } = northAxes(bearing_deg);
  const es = area.polygon.map((p) => dot(p, e));
  const ns = area.polygon.map((p) => dot(p, n));
  const [e0, e1, n0, n1] = [Math.min(...es), Math.max(...es), Math.min(...ns), Math.max(...ns)];
  if (!(e1 - e0 >= ZONE_GRID_MIN_MM && n1 - n0 >= ZONE_GRID_MIN_MM)) return null;
  if (Math.abs(ringArea(area.polygon)) < ZONE_GRID_MIN_MM) return null;
  const ec: [number, number] = [e0 + (e1 - e0) / 3, e0 + (2 * (e1 - e0)) / 3];
  const nc: [number, number] = [n0 + (n1 - n0) / 3, n0 + (2 * (n1 - n0)) / 3];
  const eb = [e0, ec[0], ec[1], e1];
  const nb = [n1, nc[1], nc[0], n0];
  const cells = {} as Record<Zone, Point[]>;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      cells[CELL[r]![c]!] = [
        at(n, e, eb[c]!, nb[r]!),
        at(n, e, eb[c + 1]!, nb[r]!),
        at(n, e, eb[c + 1]!, nb[r + 1]!),
        at(n, e, eb[c]!, nb[r + 1]!),
      ];
  return {
    method: 'grid3x3',
    bearing_deg,
    area_kind: area.kind,
    n,
    e,
    e_cuts: ec,
    n_cuts: nc,
    e_range: [e0, e1],
    n_range: [n0, n1],
    cells,
  };
}

export function zoneOfPoint(g: ZoneGrid, p: Point): Zone {
  return CELL[rowOf(g, dot(p, g.n))]![colOf(g, dot(p, g.e))]!;
}

/** Keeps the part of `poly` on one side of a cut line: `sign` 1 keeps coordinate >= cut. */
function cut(poly: Point[], axis: Point, value: number, sign: 1 | -1): Point[] {
  if (poly.length < 3) return [];
  return clipHalfPlane(
    poly,
    { x: axis.x * value, y: axis.y * value },
    {
      x: axis.x * sign,
      y: axis.y * sign,
    },
  );
}

/**
 * The share of a polygon's area in each zone. The outer rows and columns run on without end, so a
 * room that reaches past the area still has every part counted and the shares sum to 1. Null for
 * a polygon with no area.
 */
export function zoneShares(g: ZoneGrid, polygon: readonly Point[]): ZoneShares | null {
  const poly = [...polygon];
  if (poly.length < 3 || Math.abs(ringArea(poly)) < 1) return null;
  const cols = [
    cut(poly, g.e, g.e_cuts[0], -1),
    cut(cut(poly, g.e, g.e_cuts[0], 1), g.e, g.e_cuts[1], -1),
    cut(poly, g.e, g.e_cuts[1], 1),
  ];
  const areas = {} as Record<Zone, number>;
  let total = 0;
  for (let c = 0; c < 3; c++) {
    const col = cols[c]!;
    const rows = [
      cut(col, g.n, g.n_cuts[1], 1),
      cut(cut(col, g.n, g.n_cuts[1], -1), g.n, g.n_cuts[0], 1),
      cut(col, g.n, g.n_cuts[0], -1),
    ];
    for (let r = 0; r < 3; r++) {
      const piece = rows[r]!;
      const a = piece.length < 3 ? 0 : Math.abs(ringArea(piece));
      areas[CELL[r]![c]!] = a;
      total += a;
    }
  }
  if (total <= 0) return null;
  const out = {} as ZoneShares;
  for (const z of ZONES) out[z] = areas[z] / total;
  return out;
}

/** The area centroid of a polygon (the existing `polygonCentroid`). */
export function areaCentroid(polygon: readonly Point[]): Point {
  return polygonCentroid([...polygon]);
}

/** The default zoning method. */
export const GRID_3X3: VastuZoningMethod = {
  id: 'grid3x3',
  grid: zoneGrid,
  zoneOfPoint,
  shares: zoneShares,
};
