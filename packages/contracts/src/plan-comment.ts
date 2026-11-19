import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const elementId = z.string().min(1).max(80);

/**
 * BF-140 running DS-060 (0.100.0): comments on a plan, for the people on it (owner, editors,
 * commenters). Viewers and link holders neither read nor write them (D-DS row). Comment text is
 * written by people only: it is never sent to the rule-based reader, the AI gateway or any model,
 * never logged, and never put in an event or a notification.
 */
export const PLAN_COMMENT_MAX = 2000;
export const PlanCommentBody = z.string().trim().min(1).max(PLAN_COMMENT_MAX);

/** What a thread is pinned to: an element, a point on a level, or the plan as a whole. */
export const PlanCommentAnchor = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('element'),
      element_kind: z.enum(['wall', 'opening', 'room', 'furniture']),
      element_id: elementId,
      level_id: elementId.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('point'),
      level_id: elementId.optional(),
      x_mm: z.number().int().min(-1_000_000).max(1_000_000),
      y_mm: z.number().int().min(-1_000_000).max(1_000_000),
    })
    .strict(),
  z.object({ kind: z.literal('plan') }).strict(),
]);
export type PlanCommentAnchor = z.infer<typeof PlanCommentAnchor>;

const mentions = z.array(z.uuid()).max(20).default([]);

export const CreatePlanThread = z
  .object({ anchor: PlanCommentAnchor, body: PlanCommentBody, mentions })
  .strict();
export type CreatePlanThread = z.infer<typeof CreatePlanThread>;

export const CreatePlanReply = z.object({ body: PlanCommentBody, mentions }).strict();
export type CreatePlanReply = z.infer<typeof CreatePlanReply>;

export const EditPlanComment = z.object({ body: PlanCommentBody }).strict();
export type EditPlanComment = z.infer<typeof EditPlanComment>;

export const MarkPlanCommentsRead = z.object({ at: isoInstant }).strict();
export type MarkPlanCommentsRead = z.infer<typeof MarkPlanCommentsRead>;

export const PlanThreadsQuery = z
  .object({ status: z.enum(['open', 'resolved']).optional() })
  .strict();
export type PlanThreadsQuery = z.infer<typeof PlanThreadsQuery>;

/**
 * One comment as a reader sees it. `body` is null when removed ("Comment removed") or hidden after
 * reports to someone other than its author ("Hidden after reports").
 */
export const PlanComment = z
  .object({
    id: z.uuid(),
    author: z
      .object({ id: z.uuid().nullable(), first_name: z.string().nullable(), is_me: z.boolean() })
      .strict(),
    body: z.string().nullable(),
    state: z.enum(['visible', 'removed', 'hidden']),
    mentions: z.array(z.object({ id: z.uuid(), first_name: z.string().nullable() }).strict()),
    created_at: isoInstant,
    edited_at: isoInstant.nullable(),
    can_edit: z.boolean(),
    can_delete: z.boolean(),
    can_report: z.boolean(),
  })
  .strict();
export type PlanComment = z.infer<typeof PlanComment>;

/**
 * A thread. `orphaned_in_version` is set when the current version no longer has the element; the
 * thread then keeps its last known position (`x_mm`, `y_mm` of the element's centre at creation).
 */
export const PlanThread = z
  .object({
    id: z.uuid(),
    anchor: PlanCommentAnchor,
    x_mm: z.number().int().nullable(),
    y_mm: z.number().int().nullable(),
    made_on_version: z.number().int().min(1),
    orphaned_in_version: z.number().int().min(1).nullable(),
    resolved: z.boolean(),
    unread: z.boolean(),
    last_activity_at: isoInstant,
    comments: z.array(PlanComment),
  })
  .strict();
export type PlanThread = z.infer<typeof PlanThread>;

export const PlanThreadList = z
  .object({
    items: z.array(PlanThread),
    unread_count: z.number().int().min(0),
    /** The owner and active members, for the mention picker. */
    people: z.array(z.object({ id: z.uuid(), first_name: z.string().nullable() }).strict()),
  })
  .strict();
export type PlanThreadList = z.infer<typeof PlanThreadList>;

/** `limits.plan_comments` (seed 046, PROPOSED estimates). */
export const PlanCommentLimitsSetting = z
  .object({
    threads_per_plan: z.number().int().positive(),
    comments_per_thread: z.number().int().positive(),
    comments_per_user_per_hour: z.number().int().positive(),
  })
  .strict();
export type PlanCommentLimitsSetting = z.infer<typeof PlanCommentLimitsSetting>;

/** The edit window for a comment's author (15 minutes, proposal, D-DS row). */
export const PLAN_COMMENT_EDIT_WINDOW_MS = 15 * 60 * 1000;
