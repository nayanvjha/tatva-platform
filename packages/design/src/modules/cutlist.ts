import {
  CUT_LIST_COLUMNS,
  HARDWARE_CSV_COLUMNS,
  type CabinetHardwareLine,
  type CabinetPart,
  type CabinetScheduleRow,
} from '@tatva/contracts';
import { csvCell } from '../plan/boq';

/**
 * Scenario 2 W3.03: the cut list and hardware list as CSV in the Tatva generic column set (a named
 * supplier's format follows D-RM-07). One row per part group: material, thickness, length, width,
 * quantity, grain and the four edge bands. Records only: no machine code, toolpaths or nesting
 * (D-RM-06). Cells go through the BOQ's `csvCell` (quoted, and a leading `=`, `+`, `-` or `@` is
 * escaped so a spreadsheet never runs it as a formula).
 */

const row = (cells: (string | number)[]) => cells.map((c) => csvCell(String(c))).join(',');
const yes = (b: boolean) => (b ? 'yes' : 'no');

export function cutListCsv(parts: readonly CabinetPart[]): string {
  const lines = [CUT_LIST_COLUMNS.join(',')];
  for (const p of parts)
    lines.push(
      row([
        p.run_id,
        p.module_id,
        p.name,
        p.material,
        p.thickness_mm,
        p.length_mm,
        p.width_mm,
        p.quantity,
        p.grain,
        yes(p.edges.l1),
        yes(p.edges.l2),
        yes(p.edges.w1),
        yes(p.edges.w2),
      ]),
    );
  return `${lines.join('\r\n')}\r\n`;
}

export function hardwareCsv(lines: readonly CabinetHardwareLine[]): string {
  const out = [HARDWARE_CSV_COLUMNS.join(',')];
  for (const l of lines) out.push(row([l.item, l.description, l.quantity, l.maker_sku ?? '']));
  return `${out.join('\r\n')}\r\n`;
}

/** The cabinet schedule as CSV: one row per module in run order. */
export function scheduleCsv(rows: readonly CabinetScheduleRow[]): string {
  const out = ['run,position,module,width_mm,height_mm,depth_mm,bottom_mm,material,finish'];
  for (const r of rows)
    out.push(
      row([
        r.run_id,
        r.position,
        r.label,
        r.width_mm,
        r.height_mm,
        r.depth_mm,
        r.bottom_mm,
        r.material,
        r.finish ?? '',
      ]),
    );
  return `${out.join('\r\n')}\r\n`;
}
