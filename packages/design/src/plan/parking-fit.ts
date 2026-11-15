import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan } from './analyse';
import { PARKING_BAY, parkingClearWidth } from './india';
import { EXTERIOR_WALL_MM } from './model';
import { classifyEdges } from './site';

/**
 * BF-044 item 12: does a car bay fit at the road edge of the open space on a drawn plan? Rule
 * based and read only: the plan is never changed. BF-071's `add_parking` command calls this
 * before it adds a porch, and shows the reason and numbers when the answer is no.
 *
 * Along the road edge (the plot's entrance edge, else its main road edge), the open space in
 * front of the house is measured strip by strip: from the road edge to the house's outer wall face
 * (the outline less half an outer wall), or to the back of the plot where nothing is built. The
 * bay fits where a run along the road at least the bay width (2,750 mm a car, HBC 2017 garage
 * minimum) is at least the bay depth (5,400 mm) deep.
 */

export type ParkingFit =
  | {
      fits: true;
      /** Where along the road edge the free run is (mm from the edge's first corner). */
      along_mm: [number, number];
      numbers: ParkingFitNumbers;
    }
  | { fits: false; reason: string; numbers: Partial<ParkingFitNumbers> };

export interface ParkingFitNumbers {
  road_edge_mm: number;
  bay_width_mm: number;
  bay_depth_mm: number;
  /** The widest run along the road at least the bay depth deep. */
  free_width_mm: number;
  /** The deepest open space anywhere along the road. */
  free_depth_mm: number;
}

const ft = (mm: number) => Math.round(mm / 304.8);

export function parkingFit(plan: PlanScene, cars: number): ParkingFit {
  const bayW = parkingClearWidth(Math.max(1, Math.min(2, Math.round(cars))));
  const bayD = PARKING_BAY.depth_mm;
  const site = plan.site;
  if (!site)
    return {
      fits: false,
      reason: 'The plan has no plot drawn, so Tatva cannot see the road side.',
      numbers: { bay_width_mm: bayW, bay_depth_mm: bayD },
    };
  const idx = site.entrance_edge ?? classifyEdges(site).find((e) => e.main_road)?.edge_index;
  if (idx === undefined || idx === null)
    return {
      fits: false,
      reason: 'The plot has no road side marked, so Tatva cannot tell where a car would come in.',
      numbers: { bay_width_mm: bayW, bay_depth_mm: bayD },
    };
  const P = site.plot.map((p) => ({ x: p.x_mm, y: p.y_mm }));
  const a = P[idx]!;
  const b = P[(idx + 1) % P.length]!;
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  // The inward normal: the side of the edge the plot's centre lies on.
  const c = P.reduce((s, p) => ({ x: s.x + p.x / P.length, y: s.y + p.y / P.length }), {
    x: 0,
    y: 0,
  });
  let n = { x: -d.y, y: d.x };
  if ((c.x - a.x) * n.x + (c.y - a.y) * n.y < 0) n = { x: -n.x, y: -n.y };
  const local = (p: Point) => ({
    u: (p.x - a.x) * d.x + (p.y - a.y) * d.y,
    v: (p.x - a.x) * n.x + (p.y - a.y) * n.y,
  });
  const plotDepth = Math.max(...P.map((p) => local(p).v));
  const outlines = analysePlan(plan).outlines.map((o) => o.polygon.map(local));
  const half = EXTERIOR_WALL_MM / 2;
  // Breakpoints along the road: the edge's ends and every outline corner between them.
  const us = [
    ...new Set([0, L, ...outlines.flat().map((p) => p.u)].filter((u) => u >= 0 && u <= L)),
  ].sort((x, y) => x - y);
  // Corners are on the wall centre line: widen each house strip by half an outer wall.
  const strips: { u0: number; u1: number; depth: number }[] = [];
  for (let i = 0; i + 1 < us.length; i++) {
    const u0 = us[i]!;
    const u1 = us[i + 1]!;
    if (u1 - u0 < 1) continue;
    let depth = plotDepth;
    for (const ring of outlines) {
      for (let k = 0; k < ring.length; k++) {
        const p = ring[k]!;
        const q = ring[(k + 1) % ring.length]!;
        // The house's nearest wall over this strip (any edge that spans part of it).
        const lo = Math.min(p.u, q.u) - half;
        const hi = Math.max(p.u, q.u) + half;
        if (hi <= u0 || lo >= u1) continue;
        depth = Math.min(depth, Math.min(p.v, q.v) - half);
      }
    }
    strips.push({ u0, u1, depth: Math.max(0, depth) });
  }
  let best: [number, number] | null = null;
  let run: [number, number] | null = null;
  for (const s of strips) {
    if (s.depth >= bayD) {
      run = run && Math.abs(run[1] - s.u0) < 1 ? [run[0], s.u1] : [s.u0, s.u1];
      if (!best || run[1] - run[0] > best[1] - best[0]) best = [run[0], run[1]];
    } else run = null;
  }
  const numbers: ParkingFitNumbers = {
    road_edge_mm: Math.round(L),
    bay_width_mm: bayW,
    bay_depth_mm: bayD,
    free_width_mm: best ? Math.round(best[1] - best[0]) : 0,
    free_depth_mm: Math.round(Math.max(0, ...strips.map((s) => s.depth))),
  };
  if (best && best[1] - best[0] >= bayW)
    return {
      fits: true,
      along_mm: [Math.round(best[0]), Math.round(best[0] + bayW)],
      numbers,
    };
  const what = cars >= 2 ? 'Two cars need' : 'A car needs';
  return {
    fits: false,
    reason:
      numbers.free_width_mm === 0
        ? `${what} an open space about ${ft(bayD)} ft deep from the road; the deepest open space in front of this house is about ${ft(numbers.free_depth_mm)} ft.`
        : `${what} about ${ft(bayW)} ft of width at the road side; the open space at least ${ft(bayD)} ft deep is about ${ft(numbers.free_width_mm)} ft wide.`,
    numbers,
  };
}
