import type { PlanCabinetRun, PlanScene } from '@tatva/contracts';
import { PlanLimits } from '@tatva/contracts';
import { PlanCommandError } from './errors';

/**
 * Scenario 2 W3.03: the editor's one command for modular cabinets. The configurator computes the
 * runs with `@tatva/design` modules (fill, edit) and sets them in one step (one undo step, one
 * entry in the version history); the editor's save then stores them through the plan store like
 * any plan edit. An empty list removes the section, so a plan without cabinets reads as before.
 */
export type CabinetRunsCommand = { type: 'set_cabinet_runs'; runs: PlanCabinetRun[] };

export function applyCabinetRunsCommand(plan: PlanScene, c: CabinetRunsCommand): PlanScene {
  if (c.runs.length > PlanLimits.cabinet_runs)
    throw new PlanCommandError(`A plan holds at most ${PlanLimits.cabinet_runs} cabinet runs.`);
  if (c.runs.some((r) => r.modules.length > PlanLimits.cabinet_modules))
    throw new PlanCommandError(
      `A cabinet run holds at most ${PlanLimits.cabinet_modules} modules.`,
    );
  const { cabinet_runs: _old, ...rest } = plan;
  return c.runs.length > 0 ? { ...rest, cabinet_runs: c.runs } : rest;
}
