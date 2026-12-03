import type { CabinetModuleKind, PlanCabinetRun, PlanFinding } from '@tatva/contracts';
import type { PlanAnalysis } from '../plan/analyse';
import type { KitchenCandidate } from '../plan/kitchen';
import {
  kitchenModuleGrid,
  kitchenWallModules,
  type KitchenModuleKind,
  type KitchenWallModuleKind,
} from '../plan/kitchen-modules';
import { fillModules, type FixedModule } from './fill';

/**
 * Scenario 2 W3.03: "Fill with modules" on a kitchen layout candidate. Each wall counter run of the
 * candidate becomes a stored floor run and a wall run on the same wall face; the IE-M1g grid gives
 * the fixed modules (sink, hob, fridge housing, blind corners; the window gaps and the chimney
 * space above), and the W3.03 filler fills the rest with library widths and fillers within limits.
 * An island counter has no wall to attach to and is left out with a note. Pure.
 */

const FLOOR_KIND: Partial<Record<KitchenModuleKind, CabinetModuleKind>> = {
  sink_base: 'sink_base',
  hob_base: 'hob_base',
  fridge_tall: 'appliance_housing',
  corner_blind: 'corner_base',
};
const WALL_KIND: Partial<Record<KitchenWallModuleKind, CabinetModuleKind>> = {
  window_gap: 'open',
  chimney: 'open',
};

export interface CandidateRuns {
  runs: PlanCabinetRun[];
  findings: PlanFinding[];
}

export type RunDefaults = Pick<
  PlanCabinetRun,
  'carcass' | 'board_mm' | 'shutter_finish' | 'hardware'
>;

export const RUN_DEFAULTS: RunDefaults = {
  carcass: 'bwp_ply',
  board_mm: 18,
  shutter_finish: null,
  hardware: 'soft_close',
};

export function runsFromCandidate(
  candidate: KitchenCandidate,
  analysis: PlanAnalysis,
  levelId: string,
  idPrefix: string,
  defaults: RunDefaults = RUN_DEFAULTS,
): CandidateRuns {
  const findings: PlanFinding[] = [];
  const runs: PlanCabinetRun[] = [];
  const grid = kitchenModuleGrid(candidate);
  if (grid.reason) {
    findings.push({
      rule_id: 'CAB-02',
      severity: 'error',
      basis: 'geometric',
      message: grid.reason,
      element_ids: [],
      source: null,
    });
    return { runs, findings };
  }
  const wallGrid = kitchenWallModules(candidate, grid, analysis);
  candidate.runs.forEach((cr, i) => {
    if (cr.wall_id === null) {
      findings.push({
        rule_id: 'CAB-15',
        severity: 'info',
        basis: 'assumption',
        message: 'Island cabinets are not designed here yet; the island counter is left out.',
        element_ids: [],
        source: null,
      });
      return;
    }
    const wall = analysis.walls.get(cr.wall_id);
    const [p0, p1, p2] = cr.poly;
    if (!wall || !p0 || !p1 || !p2) return;
    const tOf = (p: { x: number; y: number }) =>
      (p.x - wall.a.x) * wall.dir.x + (p.y - wall.a.y) * wall.dir.y;
    const t0 = tOf(p0);
    const t1 = tOf(p1);
    const reversed = t1 < t0;
    const start = Math.round(Math.min(t0, t1));
    const length = Math.round(Math.abs(t1 - t0));
    const inward = { x: p2.x - p1.x, y: p2.y - p1.y };
    const side: PlanCabinetRun['side'] =
      -wall.dir.y * inward.x + wall.dir.x * inward.y >= 0 ? 'left' : 'right';
    const flip = (s: number, w: number) => (reversed ? length - s - w : s);
    const make = (tier: PlanCabinetRun['tier'], fixed: FixedModule[]): PlanCabinetRun => {
      const id = `${idPrefix}-${tier === 'base' ? 'b' : 'w'}${i + 1}`;
      const outcome = fillModules(id, tier, length, fixed);
      if (outcome.reason)
        findings.push({
          rule_id: outcome.reason === 'too_short' ? 'CAB-02' : 'CAB-03',
          severity: 'error',
          basis: 'geometric',
          message:
            outcome.reason === 'too_short'
              ? 'This run is too short for a module.'
              : `This run cannot close with library modules and fillers (${outcome.open_mm} mm open).`,
          element_ids: [id],
          source: null,
        });
      return {
        id,
        level_id: levelId,
        wall_id: cr.wall_id!,
        side,
        tier,
        start_mm: start,
        length_mm: length,
        modules: outcome.modules,
        ...defaults,
      };
    };
    const floorFixed = grid.modules.flatMap((m) => {
      const kind = m.run === i ? FLOOR_KIND[m.kind] : undefined;
      return kind ? [{ kind, start_mm: flip(m.start_mm, m.width_mm), width_mm: m.width_mm }] : [];
    });
    runs.push(make('base', floorFixed));
    const wallFixed = wallGrid.modules.flatMap((m) => {
      const kind = m.run === i ? WALL_KIND[m.kind] : undefined;
      return kind ? [{ kind, start_mm: flip(m.start_mm, m.width_mm), width_mm: m.width_mm }] : [];
    });
    // Over a tall unit or housing the wall run is left open (the tall unit fills that height).
    for (const f of floorFixed)
      if (f.kind === 'appliance_housing') wallFixed.push({ ...f, kind: 'open' });
    runs.push(make('wall', mergeOpen(wallFixed)));
  });
  return { runs, findings };
}

/** Overlapping open spaces become one (a window beside the chimney or the housing). */
function mergeOpen(fixed: FixedModule[]): FixedModule[] {
  const sorted = [...fixed].sort((a, b) => a.start_mm - b.start_mm);
  const out: FixedModule[] = [];
  for (const f of sorted) {
    const prev = out.at(-1);
    if (prev && f.start_mm < prev.start_mm + prev.width_mm) {
      prev.width_mm =
        Math.max(prev.start_mm + prev.width_mm, f.start_mm + f.width_mm) - prev.start_mm;
    } else out.push({ ...f });
  }
  return out;
}
