import type { PlanPanelDesign, PlanScene } from '@tatva/contracts';
import { PlanLimits } from '@tatva/contracts';
import { PlanCommandError } from './errors';

/**
 * Scenario 2 W3.05: the editor's one command for wall panels: the panel tool computes the designs
 * and sets them in one step (one undo step); the editor's save stores them like any edit. An empty
 * list removes the section.
 */
export type PanelDesignsCommand = { type: 'set_panel_designs'; designs: PlanPanelDesign[] };

export function applyPanelDesignsCommand(plan: PlanScene, c: PanelDesignsCommand): PlanScene {
  if (c.designs.length > PlanLimits.panel_designs)
    throw new PlanCommandError(`A plan holds at most ${PlanLimits.panel_designs} panel designs.`);
  const { panel_designs: _old, ...rest } = plan;
  return c.designs.length > 0 ? { ...rest, panel_designs: c.designs } : rest;
}
