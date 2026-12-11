import type { CabinetPart, PartRole, PartSpecPart, PlanCabinetRun } from '@tatva/contracts';
import { PlanCabinetModule } from '@tatva/contracts';
import { CABINET_FIGURES as F, moduleSize } from '../../modules/library';
import { moduleParts, type ModuleSizeOverride } from '../../modules/parts';

/**
 * AHS-P02.3: places the parts of one cabinet module in its local frame L, from the cut list that
 * `moduleParts` (and, for a wardrobe section, `wardrobeParts`) already writes. No new spec: run
 * cabinets compile from `cabinet_runs` (RECONCILIATION.md). Every placed box keeps the cut-list
 * size (thickness, length, width), which `cabinet.test.ts` checks part by part.
 *
 * Frame L of a module: origin back-left-bottom of the module, +x to the viewer's right facing the
 * fronts, +y towards the front, +z up from the carcass bottom (doc 19 section 4).
 *
 * Layout assumptions (drawing positions, not a fitting instruction; recorded in the AHS-P02.3
 * checkpoint):
 * - The 6 mm back is nailed on behind the carcass (`back_mm` basis), so the carcass starts at
 *   y = back and the fronts stand in front of it.
 * - Shelves are spaced evenly in the clear height between bottom and top.
 * - A blind corner's shutter stands beside the corner square, the square on the left.
 * - A wardrobe's inner drawers stand 20 mm (the shelf setback) behind the shutters, from 20 mm
 *   above the bottom, 200 mm apart; its loft box sits on the carcass top.
 * - Hardware (hinges, slides, rails, handles, legs) is not drawn; it is visual only (doc 21).
 */

/** The generated part id and role for a cut-list name; an unknown name is a programmer error. */
const ROLE: Record<string, PartRole> = {
  Side: 'side',
  Bottom: 'bottom',
  Top: 'top',
  'Front rail': 'rail',
  'Back rail': 'rail',
  'Loft shelf': 'shelf',
  Back: 'back',
  Shelf: 'shelf',
  Shutter: 'door',
  'Lower shutter': 'door',
  'Upper shutter': 'door',
  'Loft shutter': 'door',
  'Sliding shutter': 'door',
  'Drawer front': 'front',
  'Inner drawer front': 'front',
  Filler: 'other',
  'Loft side': 'side',
  'Loft top': 'top',
  'Loft back': 'back',
};

type Box = {
  id: string;
  role: PartRole;
  at: [number, number, number];
  size: [number, number, number];
};

/**
 * The module's placed parts and the cut-list rows they came from, or a reason it has none.
 * `size` (AHS-P04.4) replaces the library height and depth, as `moduleParts` takes it.
 */
export function moduleSolidParts(
  run: PlanCabinetRun,
  moduleId: string,
  size?: ModuleSizeOverride,
): { parts: PartSpecPart[]; cut: CabinetPart[] } | { parts: null; reason: string } {
  const index = run.modules.findIndex((m) => m.id === moduleId);
  if (index < 0)
    return {
      parts: null,
      reason: `module ${moduleId.slice(0, 40)} is not in this run (it has ${run.modules.length} modules)`,
    };
  const m = PlanCabinetModule.parse(run.modules[index]);
  const cut = moduleParts(run, m, size);
  if (cut.length === 0) return { parts: null, reason: `a ${m.kind} module has no parts to draw` };

  const { height_mm: H, depth_mm: D } = size ?? moduleSize(m.kind, run.tier, run);
  const W = m.width_mm;
  const t = run.board_mm;
  const b = F.back_mm.value;
  const g = F.shutter_gap_mm.value;
  const g0 = Math.floor(g / 2);
  const front = b + D;
  const loft = m.loft_mm ?? 0;
  const boxes: Box[] = [];
  const seq = new Map<string, number>();
  const next = (stem: string) => {
    const n = (seq.get(stem) ?? 0) + 1;
    seq.set(stem, n);
    return `${stem}_${n}`;
  };
  const add = (id: string, role: PartRole, at: Box['at'], size: Box['size']) =>
    boxes.push({ id, role, at, size });

  for (const p of cut) {
    const role = ROLE[p.name];
    if (!role) throw new Error(`cabinet part name ${p.name} has no placement`);
    const L = p.length_mm;
    const Wd = p.width_mm;
    const T = p.thickness_mm;
    switch (p.name) {
      case 'Side':
        add('side_l', role, [0, b, 0], [T, Wd, L]);
        add('side_r', role, [W - T, b, 0], [T, Wd, L]);
        break;
      case 'Loft side':
        add('loft_side_l', role, [0, b, H], [T, Wd, L]);
        add('loft_side_r', role, [W - T, b, H], [T, Wd, L]);
        break;
      case 'Bottom':
        add('bottom', role, [t, b, 0], [L, Wd, T]);
        break;
      case 'Top':
        add('top', role, [t, b, H - T], [L, Wd, T]);
        break;
      case 'Loft top':
        add('loft_top', role, [t, b, H + loft - T], [L, Wd, T]);
        break;
      case 'Front rail':
        add('rail_front', role, [t, front - Wd, H - T], [L, Wd, T]);
        break;
      case 'Back rail':
        add('rail_back', role, [t, b, H - T], [L, Wd, T]);
        break;
      case 'Loft shelf':
        add('loft_shelf', role, [t, b, F.housing_clear_mm.value], [L, Wd, T]);
        break;
      case 'Back':
        add('back', role, [0, 0, 0], [Wd, T, L]);
        break;
      case 'Loft back':
        add('loft_back', role, [0, 0, H], [Wd, T, L]);
        break;
      case 'Shelf': {
        const clear = H - 2 * t - p.quantity * T;
        for (let k = 1; k <= p.quantity; k++)
          add(
            next('shelf'),
            role,
            [t, b, t + Math.floor((k * clear) / (p.quantity + 1)) + (k - 1) * T],
            [L, Wd, T],
          );
        break;
      }
      case 'Shutter':
      case 'Lower shutter':
      case 'Upper shutter':
      case 'Loft shutter': {
        // A blind corner shows one shutter beside the corner square (on the left).
        const x0 = m.kind === 'corner_base' ? W - (Wd + g) : 0;
        const pitch = p.quantity > 1 ? Math.floor(W / p.quantity) : Wd + g;
        const z0 =
          p.name === 'Upper shutter'
            ? Math.floor((H * 2) / 3) + g0
            : p.name === 'Loft shutter'
              ? m.kind === 'wardrobe'
                ? H + g0
                : F.housing_clear_mm.value + g0
              : g0;
        for (let c = 0; c < p.quantity; c++)
          add(
            next(p.name === 'Loft shutter' ? 'loft_door' : 'door'),
            role,
            [x0 + c * pitch + g0, front, z0],
            [Wd, T, L],
          );
        break;
      }
      case 'Sliding shutter':
        add(next('door'), role, [g0, front, g0], [Wd, T, L]);
        break;
      case 'Drawer front': {
        const pitch = Math.floor(H / p.quantity);
        for (let k = 0; k < p.quantity; k++)
          add(next('drawer_front'), role, [g0, front, k * pitch + g0], [Wd, T, L]);
        break;
      }
      case 'Inner drawer front': {
        const x = Math.floor((W - Wd) / 2);
        const y = front - F.shelf_setback_mm.value - T;
        for (let k = 0; k < p.quantity; k++)
          add(next('inner_drawer'), role, [x, y, t + 20 + k * 200], [Wd, T, L]);
        break;
      }
      case 'Filler':
        add('filler', role, [0, 0, 0], [Wd, T, L]);
        break;
      default:
        throw new Error(`cabinet part name ${p.name} has no placement`);
    }
  }
  const fronts = new Set<PartRole>(['door', 'front', 'other']);
  const parts = boxes.map((x): PartSpecPart => ({
    id: x.id,
    role: x.role,
    frame: { at: x.at, rot_z_deg: 0 },
    ops: [{ op: 'box', size: x.size }],
    finish_id: fronts.has(x.role) ? run.shutter_finish : null,
    board_mm: x.size.reduce((a, v) => Math.min(a, v)) >= 3 ? Math.min(...x.size, 60) : null,
    grain: x.role === 'side' || fronts.has(x.role) ? 'length' : 'none',
  }));
  return { parts, cut };
}
