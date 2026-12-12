import { PlanBrief, PlanSummary } from './plan';
import { HomeRequirements, Lock, PlanConversationTurn } from './plan-requirements';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * BF-081 running DS-009 (0.95.0): home projects, the member's list above plans. "Home project" is
 * its own word, separate from the room designer's `design_projects` and professionals' portfolio
 * projects. Every route is owner-only, behind `features.plan_studio`, and accepts the web session.
 */
export const HomeProjectName = z.string().trim().min(1).max(80);

/**
 * BF-081 (D-BF-0812, REVIEW): the conversation turns and locks of the project's design, kept on
 * the project (one design per project in Simple mode), not per version. Turn text is redacted of
 * phone numbers and email addresses by the server before it is stored.
 */
export const HOME_PROJECT_TURNS_MAX = 200;
export const HomeProjectDesign = z
  .object({
    turns: z.array(PlanConversationTurn).max(HOME_PROJECT_TURNS_MAX),
    locks: z.array(Lock).max(50),
  })
  .strict();
export type HomeProjectDesign = z.infer<typeof HomeProjectDesign>;

export const HomeProjectSummary = z
  .object({
    id: z.uuid(),
    name: z.string(),
    archived: z.boolean(),
    plan_count: z.number().int().min(0),
    updated_at: isoInstant,
    /** No cover picture yet (null), kept for the dashboard cards. */
    cover: z.null(),
  })
  .strict();
export type HomeProjectSummary = z.infer<typeof HomeProjectSummary>;

/** A plan inside a project, with the plan it was started from when it is an alternative (DS-011). */
export const HomeProjectPlan = z
  .object({
    ...PlanSummary.shape,
    based_on_plan_id: z.uuid().nullable(),
  })
  .strict();
export type HomeProjectPlan = z.infer<typeof HomeProjectPlan>;

export const HomeProjectDetail = z
  .object({
    ...HomeProjectSummary.shape,
    brief: PlanBrief.nullable(),
    /** BF-081: the beginner's requirements (BF-030 `HomeRequirements`), re-validated on save. */
    requirements: HomeRequirements.nullable(),
    design: HomeProjectDesign.nullable(),
    plans: z.array(HomeProjectPlan),
  })
  .strict();
export type HomeProjectDetail = z.infer<typeof HomeProjectDetail>;

export const HomeProjectList = z
  .object({ items: z.array(HomeProjectSummary), next_cursor: z.string().nullable() })
  .strict();
export type HomeProjectList = z.infer<typeof HomeProjectList>;

export const HomeProjectListQuery = z
  .object({
    archived: z.enum(['true', 'false']).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    /** Universal search (dp-search): a name substring, trimmed, 1-100 characters. */
    q: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export type HomeProjectListQuery = z.infer<typeof HomeProjectListQuery>;

export const CreateHomeProject = z
  .object({
    name: HomeProjectName,
    brief: PlanBrief.optional(),
    requirements: HomeRequirements.optional(),
    design: HomeProjectDesign.optional(),
  })
  .strict();
export type CreateHomeProject = z.infer<typeof CreateHomeProject>;

export const UpdateHomeProject = z
  .object({
    name: HomeProjectName.optional(),
    brief: PlanBrief.nullable().optional(),
    requirements: HomeRequirements.nullable().optional(),
    design: HomeProjectDesign.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'at_least_one_field' });
export type UpdateHomeProject = z.infer<typeof UpdateHomeProject>;

export const DuplicateHomeProject = z.object({ name: HomeProjectName.optional() }).strict();
export type DuplicateHomeProject = z.infer<typeof DuplicateHomeProject>;

/** `limits.home_projects` (seed 043, PROPOSED): archived projects count toward the project limit. */
export const HomeProjectLimitsSetting = z
  .object({
    projects_per_user: z.number().int().min(1),
    plans_per_project: z.number().int().min(1),
  })
  .strict();
export type HomeProjectLimitsSetting = z.infer<typeof HomeProjectLimitsSetting>;
