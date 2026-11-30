import { z } from 'zod';
import { ReviewEligibilitySetting } from './plan-review';

/**
 * BF-141 running DS-055 (0.103.0): site visits and execution approval. SD-10 option A (the plan's
 * reviewing professional records the visit) and SD-11 option B (homeowner and reviewing
 * professional both approve) were decided by delegation on 16 Nov 2026. Both switches stay off
 * until counsel reads the wording. Only the site visit submit path writes `site_verified`; no staff
 * member, job or AI writes a visit, a measurement or an approval.
 */

const isoInstant = z.iso.datetime({ offset: false });

export const SiteVisitStatus = z.enum([
  'requested',
  'in_progress',
  'submitted',
  'withdrawn',
  'expired',
]);
export type SiteVisitStatus = z.infer<typeof SiteVisitStatus>;

/** `plan_site_visit.eligibility` (seed 050): `reviewer` is SD-10 A; the DS-054 policies remain. */
export const SiteVisitEligibilitySetting = z
  .object({
    policy: z.enum(['nobody', 'reviewer']),
    /** For `reviewer`: the reviewer must also pass this DS-054 policy at submit. */
    reviewer_policy: ReviewEligibilitySetting.shape.policy.optional(),
  })
  .strict();
export type SiteVisitEligibilitySetting = z.infer<typeof SiteVisitEligibilitySetting>;

/** `limits.plan_site_visit` (seed 050, PROPOSED estimates; no published tolerance has been read). */
export const PlanSiteVisitLimitsSetting = z
  .object({
    tolerance_mm: z.number().int().min(1).max(500),
    photos_min_per_wall: z.number().int().min(0).max(10),
    photos_max_per_wall: z.number().int().min(1).max(10),
    visit_expiry_days: z.number().int().positive(),
  })
  .strict();
export type PlanSiteVisitLimitsSetting = z.infer<typeof PlanSiteVisitLimitsSetting>;

export const CreateSiteVisit = z
  .object({
    professional_id: z.uuid(),
    version: z.number().int().min(1),
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type CreateSiteVisit = z.infer<typeof CreateSiteVisit>;

export const SiteWallDifference = z
  .object({
    wall_id: z.string(),
    level_id: z.string(),
    drawn_mm: z.number().int(),
    measured_mm: z.number().int(),
    difference_mm: z.number().int(),
    within_tolerance: z.boolean(),
    photos: z.number().int().min(0),
  })
  .strict();
export type SiteWallDifference = z.infer<typeof SiteWallDifference>;

export const SiteVisitSummary = z
  .object({
    id: z.uuid(),
    plan_id: z.uuid(),
    version: z.number().int().min(1),
    status: SiteVisitStatus,
    visitor_name: z.string(),
    visitor_first_name: z.string(),
    request_note: z.string().nullable(),
    requested_at: isoInstant,
    submitted_at: isoInstant.nullable(),
    withdrawn_at: isoInstant.nullable(),
    expires_at: isoInstant,
    result_version: z.number().int().nullable(),
    tolerance_mm: z.number().int().nullable(),
    wall_count: z.number().int().min(0),
    measured_count: z.number().int().min(0),
    /** Per measured wall, largest difference first (after submit; empty before). */
    differences: z.array(SiteWallDifference),
  })
  .strict();
export type SiteVisitSummary = z.infer<typeof SiteVisitSummary>;

export const SiteVisitList = z.object({ items: z.array(SiteVisitSummary) }).strict();
export type SiteVisitList = z.infer<typeof SiteVisitList>;

/** Highest measured length accepted (the wall length limit in `plan.ts`). */
export const SITE_MEASURED_MAX_MM = 200_000;

export const SiteMeasurement = z
  .object({
    element_id: z.string().min(1).max(80),
    measured_mm: z.number().int().min(1).max(SITE_MEASURED_MAX_MM),
    note: z.string().trim().min(1).max(300).nullable().optional(),
    photo_file_ids: z.array(z.uuid()).max(10),
  })
  .strict();
export type SiteMeasurement = z.infer<typeof SiteMeasurement>;

export const PutSiteMeasurements = z
  .object({ measurements: z.array(SiteMeasurement).max(400) })
  .strict()
  .refine((b) => new Set(b.measurements.map((m) => m.element_id)).size === b.measurements.length, {
    message: 'Each wall once.',
  });
export type PutSiteMeasurements = z.infer<typeof PutSiteMeasurements>;

export const SiteVisitWall = z
  .object({
    wall_id: z.string(),
    level_id: z.string(),
    level_name: z.string(),
    rooms: z.array(z.string()),
    drawn_mm: z.number().int(),
  })
  .strict();
export type SiteVisitWall = z.infer<typeof SiteVisitWall>;

export const SiteVisitDetail = z
  .object({
    visit: SiteVisitSummary,
    plan_title: z.string(),
    owner_first_name: z.string(),
    walls: z.array(SiteVisitWall),
    measurements: z.array(SiteMeasurement),
    limits: z
      .object({
        tolerance_mm: z.number().int(),
        photos_min_per_wall: z.number().int(),
        photos_max_per_wall: z.number().int(),
      })
      .strict(),
  })
  .strict();
export type SiteVisitDetail = z.infer<typeof SiteVisitDetail>;

export const ConfirmBody = z.object({ confirm: z.literal(true) }).strict();
export type ConfirmBody = z.infer<typeof ConfirmBody>;

export const SiteVisitSubmitted = z
  .object({
    result_version: z.number().int().min(1),
    verified_count: z.number().int().min(0),
    outside_count: z.number().int().min(0),
    differences: z.array(SiteWallDifference),
    /**
     * Scenario 2 W1.07: locks the measured plan breaks (a site visit is never refused). Optional so
     * installed apps keep parsing; the server sends it once an app build that reads it has shipped.
     */
    lock_notices: z
      .array(z.object({ lock_id: z.string(), message: z.string() }).strict())
      .optional(),
  })
  .strict();
export type SiteVisitSubmitted = z.infer<typeof SiteVisitSubmitted>;

export const SiteVisitListQuery = z.object({ status: SiteVisitStatus.optional() }).strict();
export type SiteVisitListQuery = z.infer<typeof SiteVisitListQuery>;

/**
 * DS-055 item 11 and BF-141 item 8: the fixed approval wording. A DRAFT FOR COUNSEL, not final:
 * counsel must read it before `features.plan_execution_approval` is switched on.
 */
export const EXECUTION_APPROVAL_WORDING_VERSION = 'draft-counsel-2026-11-16';
export const EXECUTION_APPROVAL_WORDING =
  '[COUNSEL] Draft wording for counsel, not final. I approve this version of the plan for execution. I have read the check report and the professional review of this version. This approval is not a building approval, a structural sign-off, a contract, a quote or a payment.';
export const EXECUTION_APPROVAL_BUTTON = 'I approve this version for execution';

export const ExecutionApprovalParty = z
  .object({ name: z.string(), approved_at: isoInstant.nullable() })
  .strict();

export const ExecutionApprovalState = z
  .object({
    plan_id: z.uuid(),
    version: z.number().int().min(1),
    /** The ladder reached "Site verified" on this version. */
    ready: z.boolean(),
    enabled: z.boolean(),
    wording: z.literal(EXECUTION_APPROVAL_WORDING),
    wording_version: z.string(),
    owner: ExecutionApprovalParty,
    reviewer: ExecutionApprovalParty.nullable(),
    completed_at: isoInstant.nullable(),
    withdrawn_at: isoInstant.nullable(),
  })
  .strict();
export type ExecutionApprovalState = z.infer<typeof ExecutionApprovalState>;

export const ApproveExecution = z
  .object({ version: z.number().int().min(1), confirm: z.literal(true) })
  .strict();
export type ApproveExecution = z.infer<typeof ApproveExecution>;

export const WithdrawExecutionApproval = z.object({ version: z.number().int().min(1) }).strict();
export type WithdrawExecutionApproval = z.infer<typeof WithdrawExecutionApproval>;

export const ExecutionApprovalQuery = z
  .object({ version: z.coerce.number().int().min(1).max(100_000).optional() })
  .strict();
export type ExecutionApprovalQuery = z.infer<typeof ExecutionApprovalQuery>;
