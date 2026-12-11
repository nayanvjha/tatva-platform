import type { CabinetHardwareLine, PlanCabinetRun } from '@tatva/contracts';
import { CABINET_FIGURES as F, MODULE_LIBRARY, moduleSize } from './library';
import { moduleFronts } from './parts';
import { wardrobeHardware } from './wardrobe';

/**
 * Scenario 2 W3.03: the hardware list. Counts are Tatva assumptions a professional reviews:
 * hinges per shutter by its height (two up to 900 mm, three up to 1,600 mm, else four); one drawer
 * channel pair per drawer; one handle per shutter or drawer front; four legs per floor carcass
 * (six from 900 mm wide); two hangers per wall unit. Lines are grouped by description. A catalogue
 * maker SKU fills `maker_sku` once hardware rows exist in the catalogue (none today).
 */

export function hingesFor(shutterHeight: number): number {
  return shutterHeight <= 900 ? 2 : shutterHeight <= 1_600 ? 3 : 4;
}

/**
 * The drawer channel length for a carcass `D` mm deep (A, Tatva assumption): the next 50 mm step
 * at least 50 mm short of the depth. AHS-P04.1 reuses it for a desk drawer's box and front swing.
 */
export function drawerRunnerLengthMm(D: number): number {
  return Math.floor((D - 50) / 50) * 50;
}

export function cabinetHardware(runs: readonly PlanCabinetRun[]): CabinetHardwareLine[] {
  const lines = new Map<string, CabinetHardwareLine>();
  const add = (item: CabinetHardwareLine['item'], description: string, quantity: number) => {
    if (quantity <= 0) return;
    const key = `${item}|${description}`;
    const line = lines.get(key);
    if (line) line.quantity += quantity;
    else lines.set(key, { item, description, quantity, maker_sku: null });
  };
  for (const run of runs) {
    if (run.family === 'wardrobe') {
      wardrobeHardware(run, add, hingesFor);
      continue;
    }
    const soft = run.hardware === 'soft_close';
    for (const m of run.modules) {
      const spec = MODULE_LIBRARY[m.kind];
      if (!spec.carcass) continue;
      const { height_mm: H, depth_mm: D } = moduleSize(m.kind, run.tier, run);
      for (const f of moduleFronts(m.kind, m.width_mm, H)) {
        add('handle', 'Handle', f.n);
        if (f.name === 'Drawer front') {
          const len = drawerRunnerLengthMm(D);
          add(
            'drawer_channel',
            `${soft ? 'Soft-close' : 'Ball-bearing'} drawer channel pair, ${len} mm`,
            f.n,
          );
        } else
          add(
            'hinge',
            `${soft ? 'Soft-close concealed' : 'Concealed'} hinge, 35 mm cup`,
            hingesFor(f.h) * f.n,
          );
      }
      if (run.tier === 'wall') add('wall_hanger', 'Wall-unit hanger', 2);
      else add('leg', `Adjustable leg, ${F.leg_height_mm.value} mm`, m.width_mm >= 900 ? 6 : 4);
    }
  }
  return [...lines.values()];
}
