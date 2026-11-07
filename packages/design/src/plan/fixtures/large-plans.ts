import type { PlanNode, PlanOpening, PlanRoom, PlanScene, PlanWall } from '@tatva/contracts';
import { createBlankPlan, EXTERIOR_WALL_MM, INTERIOR_WALL_MM, provenance } from '../model';

/**
 * Large test plans for canvas performance work (DS-027). Deterministic: the same size always
 * gives the same plan. Rooms sit on a grid of 3 m cells; walls are the cell edges, and a few
 * interior walls are split at their middle so the wall count is exact. Up to 100 cells get a
 * named room (the room limit), all but the first with a door; outer walls get windows while the opening limit
 * allows. Test data only: never shown as a real plan (the editor marks it "Test plan").
 */

export type GridPlanSize = 50 | 200 | 400;
export const GRID_PLAN_SIZES: readonly GridPlanSize[] = [50, 200, 400];

const CELL_MM = 3_000;
const MAX_ROOMS = 100;
const MAX_OPENINGS = 200;
const ROOM_TYPES = ['bedroom', 'living', 'kitchen', 'bathroom', 'dining', 'study'] as const;

/** Edge count of a grid of r rows and c columns of cells. */
function edges(r: number, c: number) {
  return r * (c + 1) + c * (r + 1);
}

/** The largest near-square grid whose edge count does not exceed n. */
function gridFor(n: number): { rows: number; cols: number } {
  let best = { rows: 1, cols: 1 };
  for (let r = 1; edges(r, r) <= n; r++) {
    for (const c of [r, r + 1]) {
      if (edges(r, c) <= n && edges(r, c) > edges(best.rows, best.cols))
        best = { rows: r, cols: c };
    }
  }
  return best;
}

export function gridPlan(walls: GridPlanSize): PlanScene {
  const { rows, cols } = gridFor(walls);
  const plan = createBlankPlan(`Test plan, ${walls} walls`);
  // Everything sits on the plan's one level (plan-2, DS-006).
  const level = plan.levels[0]!.id;
  const nodes: PlanNode[] = [];
  const nodeId = (r: number, c: number) => `n${r * (cols + 1) + c + 1}`;
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++)
      nodes.push({ id: nodeId(r, c), level_id: level, x_mm: c * CELL_MM, y_mm: r * CELL_MM });

  interface Edge {
    a: string;
    b: string;
    exterior: boolean;
    /** Cell above/left and below/right, as row-major cell numbers or -1 outside. */
    key: string;
  }
  const list: Edge[] = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c < cols; c++)
      list.push({
        a: nodeId(r, c),
        b: nodeId(r, c + 1),
        exterior: r === 0 || r === rows,
        key: `h${r},${c}`,
      });
  for (let c = 0; c <= cols; c++)
    for (let r = 0; r < rows; r++)
      list.push({
        a: nodeId(r, c),
        b: nodeId(r + 1, c),
        exterior: c === 0 || c === cols,
        key: `v${r},${c}`,
      });

  // Split interior edges at their middle until the count is exact.
  let extra = walls - list.length;
  const out: (Edge & { id: string; len: number })[] = [];
  let wallNo = 1;
  let midNo = nodes.length + 1;
  const pos = new Map(nodes.map((n) => [n.id, n]));
  for (const e of list) {
    const a = pos.get(e.a)!;
    const b = pos.get(e.b)!;
    if (extra > 0 && !e.exterior) {
      extra--;
      const mid: PlanNode = {
        id: `n${midNo++}`,
        level_id: level,
        x_mm: (a.x_mm + b.x_mm) / 2,
        y_mm: (a.y_mm + b.y_mm) / 2,
      };
      nodes.push(mid);
      out.push({ ...e, b: mid.id, id: `w${wallNo++}`, len: CELL_MM / 2 });
      out.push({ ...e, a: mid.id, id: `w${wallNo++}`, len: CELL_MM / 2 });
    } else out.push({ ...e, id: `w${wallNo++}`, len: CELL_MM });
  }

  const planWalls: PlanWall[] = out.map((e) => ({
    id: e.id,
    a: e.a,
    b: e.b,
    thickness_mm: e.exterior ? EXTERIOR_WALL_MM : INTERIOR_WALL_MM,
    kind: e.exterior ? 'exterior' : 'interior',
    length: provenance('user', e.len),
  }));
  // The first wall piece of each grid edge carries its openings.
  const firstOf = new Map<string, (typeof out)[number]>();
  for (const e of out) if (!firstOf.has(e.key)) firstOf.set(e.key, e);

  const rooms: PlanRoom[] = [];
  const openings: PlanOpening[] = [];
  let openNo = 1;
  const addOpening = (key: string, kind: 'door' | 'window') => {
    const e = firstOf.get(key);
    if (!e || openings.length >= MAX_OPENINGS) return;
    const door = kind === 'door';
    const width = door ? 900 : 1_200;
    if (e.len < width + 200) return;
    openings.push({
      id: `o${openNo++}`,
      wall_id: e.id,
      kind,
      offset_mm: e.len / 2,
      width_mm: width,
      height_mm: door ? 2_100 : 1_200,
      sill_mm: door ? 0 : 900,
      swing: door ? 'left' : 'none',
      side: 1,
      provenance: provenance('user', width),
    });
  };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (rooms.length >= MAX_ROOMS) break;
      const i = rooms.length;
      rooms.push({
        id: `r${i + 1}`,
        level_id: level,
        name: `Room ${i + 1}`,
        type: ROOM_TYPES[i % ROOM_TYPES.length]!,
        anchor: { x_mm: c * CELL_MM + CELL_MM / 2, y_mm: r * CELL_MM + CELL_MM / 2 },
        finishes: null,
      });
      // Doors on the top wall; the top row's on the left wall (the corner room has none).
      if (r > 0) addOpening(`h${r},${c}`, 'door');
      else if (c > 0) addOpening(`v0,${c}`, 'door');
    }
  for (let c = 0; c < cols; c++) {
    addOpening(`h0,${c}`, 'window');
    addOpening(`h${rows},${c}`, 'window');
  }
  for (let r = 0; r < rows; r++) {
    addOpening(`v${r},0`, 'window');
    addOpening(`v${r},${cols}`, 'window');
  }

  return { ...plan, nodes, walls: planWalls, openings, rooms };
}
