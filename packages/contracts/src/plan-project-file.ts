import { PlanId, PlanSceneAny } from './plan';
import { HomeRequirements, Lock, LOCKS_MAX, PlanConversation } from './plan-requirements';
import { z } from './zod';

/**
 * BF-080 (D-BF-0804, REVIEW): "Download my project" writes one `<name>.tatva-project.json` that
 * holds the whole design kept in this browser, so the person can keep a copy or move it to another
 * laptop. It never holds the Simple or Advanced mode: that is a device setting (D-BF-0115).
 * Each uploaded plan image is embedded as base64 with its type and name. Nothing here is sent to a
 * server; the shape exists so an imported file is checked before anything is trusted.
 */
export const PLAN_PROJECT_SCHEMA = 'tatva-project-1';

/** Refuse a file over this many bytes before parsing it (an estimate: a 20 MB image grows to
 * about 27 MB as base64, plus the plan and its versions). */
export const PLAN_PROJECT_FILE_MAX_BYTES = 40 * 1024 * 1024;

/** The same 20 MB limit as an upload; base64 makes it about four thirds longer. */
export const PLAN_PROJECT_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const BASE64_MAX_CHARS = Math.ceil(PLAN_PROJECT_IMAGE_MAX_BYTES / 3) * 4;

/** At most 20 named versions per plan, as in the browser store. */
export const PLAN_PROJECT_MAX_VERSIONS = 20;

export const PlanProjectVersion = z
  .object({
    id: z.string().min(1).max(40),
    label: z.string().min(1).max(60),
    at: z.string().min(1).max(40),
    scene: PlanSceneAny,
  })
  .strict();
export type PlanProjectVersion = z.infer<typeof PlanProjectVersion>;

/** One uploaded plan image, held per level (`set_underlay` puts the image on a level). */
export const PlanProjectUnderlay = z
  .object({
    level_id: PlanId,
    type: z.enum(['image/png', 'image/jpeg']),
    name: z.string().min(1).max(200),
    data: z
      .string()
      .min(1)
      .max(BASE64_MAX_CHARS)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type PlanProjectUnderlay = z.infer<typeof PlanProjectUnderlay>;

export const PlanProjectFile = z
  .object({
    schema: z.literal(PLAN_PROJECT_SCHEMA),
    plan: PlanSceneAny,
    requirements: HomeRequirements.nullable(),
    conversation: PlanConversation,
    locks: z.array(Lock).max(LOCKS_MAX),
    versions: z.array(PlanProjectVersion).max(PLAN_PROJECT_MAX_VERSIONS),
    underlays: z.array(PlanProjectUnderlay).max(30),
  })
  .strict();
export type PlanProjectFile = z.infer<typeof PlanProjectFile>;
