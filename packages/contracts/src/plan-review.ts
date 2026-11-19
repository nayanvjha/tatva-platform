import { z } from 'zod';
import { PlanScene, PlanValidationReport } from './plan';

/**
 * BF-141 running DS-054 (0.103.0): professional review of one plan version. A homeowner asks a
 * verified architect (SD-09 option C, decided by delegation on 16 Nov 2026) to review one named
 * version; the reviewer reads that version and the DS-053 report, comments and submits an outcome.
 * The ladder step "Professionally reviewed" is computed from the stored review, never typed in.
 * No staff member, job or AI writes a review. Every switch is off until counsel reads the wording.
 */

const isoInstant = z.iso.datetime({ offset: false });

export const ReviewScope = z.enum([
  'layout',
  'room_sizes',
  'light_air',
  'circulation',
  'accessibility',
  'stairs',
  'furniture',
]);
export type ReviewScope = z.infer<typeof ReviewScope>;

export const ReviewOutcome = z.enum(['no_concerns', 'minor_concerns', 'major_concerns']);
export type ReviewOutcome = z.infer<typeof ReviewOutcome>;

/** DS-054 item 10 (D-DS row, REVIEW): the outcomes that reach the ladder step. */
export const LADDER_OUTCOMES: readonly ReviewOutcome[] = ['no_concerns', 'minor_concerns'];

export const PlanReviewStatus = z.enum([
  'requested',
  'accepted',
  'declined',
  'submitted',
  'withdrawn',
  'expired',
]);
export type PlanReviewStatus = z.infer<typeof PlanReviewStatus>;

export const ReviewDeclineReason = z.enum([
  'not_my_service',
  'no_time',
  'not_enough_information',
  'other',
]);
export type ReviewDeclineReason = z.infer<typeof ReviewDeclineReason>;

/** DS-054 item 1: the eligibility policies; SD-09 C is `verified_with_checked_registration`. */
export const ReviewEligibilityPolicy = z.enum([
  'nobody',
  'verified_professional',
  'verified_in_categories',
  'verified_with_checked_registration',
]);
export type ReviewEligibilityPolicy = z.infer<typeof ReviewEligibilityPolicy>;

export const ReviewEligibilitySetting = z
  .object({
    policy: ReviewEligibilityPolicy,
    /** Category slugs, only read for `verified_in_categories`. */
    categories: z.array(z.string().min(1).max(60)).max(20).optional(),
  })
  .strict();
export type ReviewEligibilitySetting = z.infer<typeof ReviewEligibilitySetting>;

/** `limits.plan_review` (seed 049, PROPOSED estimates, D-DS row). */
export const PlanReviewLimitsSetting = z
  .object({
    open_requests_per_plan: z.number().int().positive(),
    requests_per_owner_per_day: z.number().int().positive(),
    comments_per_review: z.number().int().positive(),
    request_expiry_days: z.number().int().positive(),
    review_expiry_days: z.number().int().positive(),
  })
  .strict();
export type PlanReviewLimitsSetting = z.infer<typeof PlanReviewLimitsSetting>;

const scopeList = z
  .array(ReviewScope)
  .min(1)
  .max(ReviewScope.options.length)
  .refine((s) => new Set(s).size === s.length, { message: 'Each scope once.' });

export const CreatePlanReview = z
  .object({
    professional_id: z.uuid(),
    version: z.number().int().min(1),
    scope: scopeList,
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type CreatePlanReview = z.infer<typeof CreatePlanReview>;

/** The registration line: only when Tatva staff checked it (`coa_checked_at` set). */
export const ReviewRegistration = z
  .object({ body: z.literal('coa'), number: z.string().max(40), checked_at: isoInstant })
  .strict();
export type ReviewRegistration = z.infer<typeof ReviewRegistration>;

export const PlanReviewSummary = z
  .object({
    id: z.uuid(),
    plan_id: z.uuid(),
    version: z.number().int().min(1),
    status: PlanReviewStatus,
    scope: z.array(ReviewScope),
    request_note: z.string().nullable(),
    reviewer_name: z.string(),
    reviewer_first_name: z.string(),
    /** The reviewer's professional id (for "Ask {first name} to visit", SD-10 A); null once erased. */
    reviewer_professional_id: z.uuid().nullable(),
    registration: ReviewRegistration.nullable(),
    outcome: ReviewOutcome.nullable(),
    summary: z.string().nullable(),
    decline_reason: ReviewDeclineReason.nullable(),
    requested_at: isoInstant,
    responded_at: isoInstant.nullable(),
    submitted_at: isoInstant.nullable(),
    withdrawn_at: isoInstant.nullable(),
    removed_by_owner_at: isoInstant.nullable(),
    request_expires_at: isoInstant,
    review_expires_at: isoInstant.nullable(),
    /** True when this submitted review reaches the ladder on the plan's current version. */
    counts_now: z.boolean(),
  })
  .strict();
export type PlanReviewSummary = z.infer<typeof PlanReviewSummary>;

export const PlanReviewList = z.object({ items: z.array(PlanReviewSummary) }).strict();
export type PlanReviewList = z.infer<typeof PlanReviewList>;

/** A point on a level (plan millimetres). */
const ReviewPoint = z
  .object({
    level_id: z.string().min(1).max(80).nullable(),
    x_mm: z.number().int().min(-200_000).max(200_000),
    y_mm: z.number().int().min(-200_000).max(200_000),
  })
  .strict();

export const ReviewComment = z
  .object({
    id: z.uuid(),
    finding_key: z.string().nullable(),
    element_id: z.string().nullable(),
    point: ReviewPoint.nullable(),
    body: z.string(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type ReviewComment = z.infer<typeof ReviewComment>;

/** Exactly one anchor: a finding key, an element id or a point. */
export const CreateReviewComment = z
  .object({
    finding_key: z.string().min(1).max(4000).optional(),
    element_id: z.string().min(1).max(80).optional(),
    point: ReviewPoint.optional(),
    body: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine(
    (c) =>
      [c.finding_key !== undefined, c.element_id !== undefined, c.point !== undefined].filter(
        Boolean,
      ).length === 1,
    { message: 'Pin the comment to one finding, one element or one point.' },
  );
export type CreateReviewComment = z.infer<typeof CreateReviewComment>;

export const UpdateReviewComment = z.object({ body: z.string().trim().min(1).max(1000) }).strict();
export type UpdateReviewComment = z.infer<typeof UpdateReviewComment>;

export const DeclinePlanReview = z.object({ reason: ReviewDeclineReason }).strict();
export type DeclinePlanReview = z.infer<typeof DeclinePlanReview>;

export const SubmitPlanReview = z
  .object({
    outcome: ReviewOutcome,
    summary: z.string().trim().min(1).max(2000),
    /** The reviewer confirms this is their own professional opinion of the version and scope. */
    confirm: z.literal(true),
  })
  .strict();
export type SubmitPlanReview = z.infer<typeof SubmitPlanReview>;

/** The professional's list (`GET /plan-reviews`). */
export const ReviewerRequest = z
  .object({
    id: z.uuid(),
    plan_title: z.string(),
    owner_first_name: z.string(),
    version: z.number().int().min(1),
    status: PlanReviewStatus,
    scope: z.array(ReviewScope),
    requested_at: isoInstant,
    request_expires_at: isoInstant,
  })
  .strict();
export type ReviewerRequest = z.infer<typeof ReviewerRequest>;

export const ReviewerRequestList = z.object({ items: z.array(ReviewerRequest) }).strict();
export type ReviewerRequestList = z.infer<typeof ReviewerRequestList>;

export const ReviewerListQuery = z.object({ status: PlanReviewStatus.optional() }).strict();
export type ReviewerListQuery = z.infer<typeof ReviewerListQuery>;

/** The reviewer workspace: the named version only, its report and the reviewer's comments. */
export const PlanReviewDetail = z
  .object({
    review: PlanReviewSummary,
    plan_title: z.string(),
    owner_first_name: z.string(),
    scene: PlanScene,
    report: PlanValidationReport,
    comments: z.array(ReviewComment),
  })
  .strict();
export type PlanReviewDetail = z.infer<typeof PlanReviewDetail>;

/** The owner's view of one submitted review: the summary and the reviewer's comments. */
export const PlanReviewOwnerDetail = z
  .object({ review: PlanReviewSummary, comments: z.array(ReviewComment) })
  .strict();
export type PlanReviewOwnerDetail = z.infer<typeof PlanReviewOwnerDetail>;

/** Who the owner can ask: verified architects in their conversations or on the plan. */
export const ReviewCandidate = z
  .object({
    professional_id: z.uuid(),
    name: z.string(),
    first_name: z.string(),
    registration_checked_at: isoInstant.nullable(),
  })
  .strict();
export type ReviewCandidate = z.infer<typeof ReviewCandidate>;

export const ReviewCandidateList = z
  .object({ items: z.array(ReviewCandidate), enabled: z.boolean() })
  .strict();
export type ReviewCandidateList = z.infer<typeof ReviewCandidateList>;
