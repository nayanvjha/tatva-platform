import { PlanBrief } from './plan';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

/**
 * P2.5 design parity (screens 083 to 087): a homeowner shares chosen parts of one of their home
 * projects with the professional they are enquiring with, in the same request that starts the
 * enquiry. Behind `features.enquiry_project_share` (off until the founder reads the sharing words).
 *
 * The grants are the existing per-item conversation shares: a board through `board_shares` (kind
 * `conversation`, read on B-06), a plan through `plan_shares` (kind `conversation`, read through
 * `GET /plans/by-conversation/...`). The brief has no conversation grant of its own, so it is a
 * snapshot frozen at send, as a TB-3 brief card is. The record (`enquiry_project_shares`) groups
 * what was shared in one act for the card and the professional's "Shared with you" list; it never
 * grants anything itself. Nothing here carries a phone number, email or address.
 */
export const ENQUIRY_SHARE_MAX_BOARDS = 10;
export const ENQUIRY_SHARE_MAX_PLANS = 5;

const uniqueIds = (max: number) =>
  z
    .array(id)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate_id' });

/** What the homeowner ticked (084): the brief, boards on the project, plans in the project. */
export const EnquiryProjectShareInput = z
  .object({
    project_id: id,
    brief: z.boolean(),
    board_ids: uniqueIds(ENQUIRY_SHARE_MAX_BOARDS),
    plan_ids: uniqueIds(ENQUIRY_SHARE_MAX_PLANS),
  })
  .strict()
  .refine((v) => v.brief || v.board_ids.length > 0 || v.plan_ids.length > 0, {
    message: 'nothing_to_share',
    path: ['brief'],
  });
export type EnquiryProjectShareInput = z.infer<typeof EnquiryProjectShareInput>;

/** One line of the card and of the "Shared with you" list, as it was at send. */
export const ProjectShareCardItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('brief') }).strict(),
  z.object({ kind: z.literal('board'), board_id: id, title: z.string().min(1).max(120) }).strict(),
  z
    .object({
      kind: z.literal('plan'),
      plan_id: id,
      title: z.string().min(1).max(120),
      version: z.number().int().min(1),
    })
    .strict(),
]);
export type ProjectShareCardItem = z.infer<typeof ProjectShareCardItem>;

/**
 * The `project_share` message card (087's entry point in the thread): a snapshot frozen at send.
 * Sent only to a client that lists `project_share` in `x-tatva-message-kinds`; every other client
 * reads the stored plain line as `text`.
 */
export const ProjectShareCardPayload = z
  .object({
    type: z.literal('project_share'),
    share_id: id,
    project_name: z.string().min(1).max(120),
    items: z
      .array(ProjectShareCardItem)
      .min(1)
      .max(1 + ENQUIRY_SHARE_MAX_BOARDS + ENQUIRY_SHARE_MAX_PLANS),
  })
  .strict();
export type ProjectShareCardPayload = z.infer<typeof ProjectShareCardPayload>;

/**
 * `GET /conversations/:id/project-shares/:shareId` (087), for either participant. `available` is
 * live: false once the owner revoked that board or plan share, or deleted the board or plan, so
 * the professional is never offered something the server would refuse.
 */
export const EnquiryProjectShareItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('brief'), brief: PlanBrief }).strict(),
  z
    .object({
      kind: z.literal('board'),
      board_id: id,
      title: z.string().min(1).max(120),
      available: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('plan'),
      plan_id: id,
      title: z.string().min(1).max(120),
      version: z.number().int().min(1),
      available: z.boolean(),
    })
    .strict(),
]);
export type EnquiryProjectShareItem = z.infer<typeof EnquiryProjectShareItem>;

export const EnquiryProjectShare = z
  .object({
    id,
    conversation_id: id,
    project_name: z.string().min(1).max(120),
    /** The homeowner's first name only (087 "Ananya shared a project with you"). */
    homeowner_first_name: z.string().nullable(),
    shared_at: isoInstant,
    items: z.array(EnquiryProjectShareItem).min(1),
  })
  .strict();
export type EnquiryProjectShare = z.infer<typeof EnquiryProjectShare>;
