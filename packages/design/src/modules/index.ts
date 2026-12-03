/**
 * Scenario 2 W3.03: modular cabinets (kitchen first). Library sizes with their sources
 * (`library.ts`), the run filler (`fill.ts`), parts, schedule and sheets (`parts.ts`), hardware
 * (`hardware.ts`), CSV (`cutlist.ts`), checks (`checks.ts`) and runs from a kitchen layout
 * candidate (`from-candidate.ts`). Pure: the browser and the server compute the same result.
 * No CNC code, toolpaths or nesting (D-RM-06).
 */
import type { CabinetsView, PlanScene } from '@tatva/contracts';
import { checkCabinets } from './checks';
import { cabinetHardware } from './hardware';
import { cabinetSchedule, runParts, sheetCounts } from './parts';

export * from './library';
export * from './fill';
export * from './geometry';
export * from './parts';
export * from './hardware';
export * from './cutlist';
export * from './checks';
export * from './from-candidate';
export * from './wardrobe';

/** Everything a cabinets read shows, computed from one scene. */
export function cabinetsView(planId: string, version: number, scene: PlanScene): CabinetsView {
  const runs = scene.cabinet_runs ?? [];
  const check = checkCabinets(scene);
  const parts = runs.flatMap(runParts);
  return {
    plan_id: planId,
    version,
    runs: check.runs,
    findings: check.findings,
    schedule: cabinetSchedule(runs),
    parts,
    hardware: cabinetHardware(runs),
    sheets: sheetCounts(parts),
  };
}
