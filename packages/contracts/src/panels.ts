import { z } from 'zod';
import { PanelFamily, PlanFinding, PlanLimits, PlanPanelDesign } from './plan';

/**
 * Scenario 2 W3.05 (unreleased, version bump at merge): wall panel designs. The designs live in
 * the plan scene (`PlanScene.panel_designs`); pieces, the schedule and findings are computed from
 * the scene by `@tatva/design` (`panels/`) on every read. Behind `features.plan_panels` (404 while
 * off). Sizes in integer mm, areas in square metres. DXF profiles carry geometry only (D-RM-06).
 */

const version = z.coerce.number().int().min(1);

export const PanelPiece = z
  .object({
    /** Along the wall from the region start (mm). */
    x_mm: z.number().int(),
    /** Above the floor (mm). */
    z_mm: z.number().int(),
    width_mm: z.number().int(),
    height_mm: z.number().int(),
    /** A strip narrower than the module at the region end. */
    leftover: z.boolean(),
  })
  .strict();
export type PanelPiece = z.infer<typeof PanelPiece>;

export const PanelScheduleRow = z
  .object({
    design_id: z.string(),
    family: PanelFamily,
    width_mm: z.number().int(),
    height_mm: z.number().int(),
    depth_mm: z.number().int(),
    count: z.number().int().min(1),
    area_m2: z.number(),
    finish: z.string().nullable(),
    fixing: z.string(),
  })
  .strict();
export type PanelScheduleRow = z.infer<typeof PanelScheduleRow>;

export const PanelDesignView = z
  .object({
    design: PlanPanelDesign,
    state: z.enum(['draft', 'checked']),
    orphan: z.boolean(),
    /** The room the panelled face looks into, or null. */
    room_id: z.string().nullable(),
    pieces: z.array(PanelPiece),
    area_m2: z.number(),
    cut_out_m2: z.number(),
  })
  .strict();
export type PanelDesignView = z.infer<typeof PanelDesignView>;

export const PanelsView = z
  .object({
    plan_id: z.uuid(),
    version: z.number().int().min(1),
    designs: z.array(PanelDesignView),
    findings: z.array(PlanFinding),
    schedule: z.array(PanelScheduleRow),
  })
  .strict();
export type PanelsView = z.infer<typeof PanelsView>;

export const PanelsQuery = z.object({ version: version.optional() }).strict();
export type PanelsQuery = z.infer<typeof PanelsQuery>;

/** PUT: replaces every design; saved as a new plan version (409 when the base is not current). */
export const SavePanels = z
  .object({
    base_version: z.number().int().min(1),
    designs: z.array(PlanPanelDesign).max(PlanLimits.panel_designs),
  })
  .strict();
export type SavePanels = z.infer<typeof SavePanels>;
