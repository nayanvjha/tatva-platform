import type { PlanColumn, PlanScene, PlanSource } from '@tatva/contracts';
import type { Point } from '../geometry';
import type { PlanAnalysis } from './analyse';
import { PlanCommandError } from './errors';
import { wallFaces } from './faces';
import { nextPlanId, planLevel, provenance } from './model';
import { polygonOverlapArea, rectAround } from './offset';

/**
 * Columns (DS-014 sub-tasks 9 to 11, D-DS-114). Columns are drawn, never sized: every size comes
 * from the person; Tatva has no default "structural" size and does not size columns or beams.
 * A column inside a room takes its area out of that room's floor; a column overlapping a wall is
 * drawn with the wall's fill, so the two read as one, and its area is counted once.
 */

/** Size limits, as the contract (`PlanColumn`, DS-006): 100 to 3,000 mm. */
export const COLUMN_MIN_MM = 100;
export const COLUMN_MAX_MM = 3_000;
export const COLUMN_NOTE =
  'Drawn only. Tatva does not size columns or beams. A structural engineer does.';

export type ColumnCommand =
  | {
      type: 'add_column';
      x_mm: number;
      y_mm: number;
      width_mm: number;
      depth_mm: number;
      rotation_deg?: number;
      level_id?: string;
      source?: PlanSource;
      /** Fixed id (tests); a fresh `col` id otherwise. */
      id?: string;
    }
  | { type: 'move_column'; id: string; x_mm: number; y_mm: number }
  | {
      type: 'set_column';
      id: string;
      width_mm?: number;
      depth_mm?: number;
      rotation_deg?: number;
    }
  | { type: 'remove_column'; id: string };

const r = Math.round;

function checkSize(label: string, v: number | undefined): void {
  if (v === undefined) return;
  if (!Number.isFinite(v) || v < COLUMN_MIN_MM || v > COLUMN_MAX_MM)
    throw new PlanCommandError(
      `Column ${label} must be ${COLUMN_MIN_MM} to ${COLUMN_MAX_MM.toLocaleString('en-IN')} mm.`,
    );
}

function normaliseTurn(v: number | undefined): number | undefined {
  if (v === undefined) return undefined;
  if (!Number.isFinite(v)) throw new PlanCommandError('The turn must be a number of degrees.');
  const d = ((v % 360) + 360) % 360;
  return Math.round(d * 10) / 10 >= 360 ? 0 : Math.round(d * 10) / 10;
}

function needColumn(plan: PlanScene, id: string): PlanColumn {
  const c = plan.columns.find((x) => x.id === id);
  if (!c) throw new PlanCommandError(`No column ${id}.`);
  return c;
}

export function applyColumnCommand(plan: PlanScene, c: ColumnCommand): PlanScene {
  switch (c.type) {
    case 'add_column': {
      if (c.width_mm === undefined || c.depth_mm === undefined)
        throw new PlanCommandError('Type the column width and depth first.');
      checkSize('width', c.width_mm);
      checkSize('depth', c.depth_mm);
      let level_id: string;
      try {
        level_id = planLevel(plan, c.level_id).id;
      } catch {
        throw new PlanCommandError(`No level ${c.level_id}.`);
      }
      const rot = normaliseTurn(c.rotation_deg) ?? 0;
      const column: PlanColumn = {
        id: c.id ?? nextPlanId(plan, 'col'),
        level_id,
        x_mm: r(c.x_mm),
        y_mm: r(c.y_mm),
        width_mm: r(c.width_mm),
        depth_mm: r(c.depth_mm),
        ...(rot ? { rotation_deg: rot } : {}),
        provenance: provenance(c.source ?? 'user', Math.max(c.width_mm, c.depth_mm)),
      };
      return { ...plan, columns: [...plan.columns, column] };
    }
    case 'move_column': {
      needColumn(plan, c.id);
      return {
        ...plan,
        columns: plan.columns.map((x) =>
          x.id === c.id ? { ...x, x_mm: r(c.x_mm), y_mm: r(c.y_mm) } : x,
        ),
      };
    }
    case 'set_column': {
      const old = needColumn(plan, c.id);
      checkSize('width', c.width_mm);
      checkSize('depth', c.depth_mm);
      const rot = normaliseTurn(c.rotation_deg);
      const width = c.width_mm !== undefined ? r(c.width_mm) : old.width_mm;
      const depth = c.depth_mm !== undefined ? r(c.depth_mm) : old.depth_mm;
      const sized = width !== old.width_mm || depth !== old.depth_mm;
      const next: PlanColumn = {
        ...old,
        width_mm: width,
        depth_mm: depth,
        // A person typing a size makes it theirs.
        provenance: sized ? provenance('user', Math.max(width, depth)) : old.provenance,
      };
      if (rot !== undefined) {
        if (rot) next.rotation_deg = rot;
        else delete next.rotation_deg;
      }
      return { ...plan, columns: plan.columns.map((x) => (x.id === c.id ? next : x)) };
    }
    case 'remove_column': {
      needColumn(plan, c.id);
      return { ...plan, columns: plan.columns.filter((x) => x.id !== c.id) };
    }
  }
}

/** A column's outline on the plan. */
export function columnPolygon(c: PlanColumn): Point[] {
  return rectAround({ x: c.x_mm, y: c.y_mm }, c.width_mm, c.depth_mm, c.rotation_deg ?? 0);
}

/**
 * Columns overlapping an opening (finding PL-COL-01): the column's outline covers more than 1 mm²
 * of the wall under a door or window. Returns pairs of column id and opening id.
 */
export function columnOpeningClashes(
  plan: PlanScene,
  analysis: PlanAnalysis,
): { column_id: string; opening_id: string }[] {
  if (!plan.columns.length || !plan.openings.length) return [];
  const faces = wallFaces(plan, analysis);
  const out: { column_id: string; opening_id: string }[] = [];
  for (const col of plan.columns) {
    const poly = columnPolygon(col);
    const seen = new Set<string>();
    for (const f of faces.faces) {
      for (const g of f.gaps) {
        if (seen.has(g.opening_id)) continue;
        if (polygonOverlapArea(poly, g.polygon) > 1) {
          seen.add(g.opening_id);
          out.push({ column_id: col.id, opening_id: g.opening_id });
        }
      }
    }
  }
  return out;
}
