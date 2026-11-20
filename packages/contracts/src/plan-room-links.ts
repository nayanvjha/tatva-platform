import { z } from 'zod';
import { PlanId } from './plan';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const version = z.number().int().min(0);

/**
 * EC-012 stage 1 = DS-037 (home design ecosystem Prompt 012, decision D-EC-04): a room of a home
 * plan opened in the room designer. Opening it makes an ordinary design project from DS-007's
 * projection, so every installed phone build opens it as any room. The two stay linked: either side
 * can change, and the member is shown the differences. Nothing is ever copied across without the
 * member (D-EC-1202); the word "sync" never appears.
 */

export const PlanRoomLink = z
  .object({
    id,
    plan_id: id,
    plan_room_id: PlanId,
    design_project_id: id,
    linked_plan_version: version,
    linked_design_version: version,
    reviewed_plan_version: version,
    reviewed_design_version: version,
    /** The plan or the room changed since the member last reviewed. */
    plan_changed: z.boolean(),
    room_changed: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type PlanRoomLink = z.infer<typeof PlanRoomLink>;

export const PlanRoomLinkList = z.object({ items: z.array(PlanRoomLink) }).strict();
export type PlanRoomLinkList = z.infer<typeof PlanRoomLinkList>;

/** A projection note shown once the room is made ("Furniture is not carried across"). */
export const PlanRoomLinkNote = z
  .object({ code: z.string().max(60), message: z.string().max(400), ref: z.string().nullable() })
  .strict();

/** `POST /plans/{id}/rooms/{roomId}/design-project` (201). */
export const CreateRoomLinkResult = z
  .object({ link: PlanRoomLink, design_project_id: id, notes: z.array(PlanRoomLinkNote) })
  .strict();
export type CreateRoomLinkResult = z.infer<typeof CreateRoomLinkResult>;

export const RoomLinkDifference = z
  .object({
    key: z.string().max(120),
    /** Plain words: "Room width: plan 3,200 mm, room design 3,000 mm". */
    message: z.string().max(400),
    kind: z.enum([
      'size',
      'opening_added',
      'opening_removed',
      'opening_moved',
      'opening_resized',
      'measurement_state',
      'shape',
    ]),
    changed_in: z.enum(['plan', 'room', 'both']),
    plan_value: z.union([z.number(), z.string()]).nullable(),
    room_value: z.union([z.number(), z.string()]).nullable(),
  })
  .strict();
export type RoomLinkDifference = z.infer<typeof RoomLinkDifference>;

/** `GET /plans/{id}/room-links/{linkId}/differences` and the phone's differences. Data only. */
export const RoomLinkDifferences = z
  .object({
    link: PlanRoomLink,
    plan_version: version,
    design_version: version,
    status: z.enum(['in_step', 'changed', 'plan_room_unavailable']),
    differences: z.array(RoomLinkDifference),
  })
  .strict();
export type RoomLinkDifferences = z.infer<typeof RoomLinkDifferences>;

/** `POST .../reviewed`: the versions the member saw the differences at. */
export const ReviewRoomLink = z
  .object({ plan_version: z.number().int().min(1), design_version: z.number().int().min(1) })
  .strict();
export type ReviewRoomLink = z.infer<typeof ReviewRoomLink>;

/**
 * EC-012 stage 2 (D-EC-1206): `POST /plans/{id}/room-links/{linkId}/apply-room-changes`. With
 * `preview: true` nothing is written and the answer lists what would change; without it the plan
 * gets one new version holding the room designer's changes. Only changes made in the room designer
 * are sent; anything the plan cannot take exactly is skipped with a reason.
 */
export const ApplyRoomChanges = z
  .object({
    plan_version: z.number().int().min(1),
    design_version: z.number().int().min(1),
    preview: z.boolean(),
  })
  .strict();
export type ApplyRoomChanges = z.infer<typeof ApplyRoomChanges>;

export const RoomChangeSkipped = z
  .object({
    difference: RoomLinkDifference,
    reason: z.enum([
      'changed_in_plan',
      'conflict',
      'not_supported',
      'plan_refused',
      'plan_room_unavailable',
    ]),
    message: z.string().max(400),
  })
  .strict();
export type RoomChangeSkipped = z.infer<typeof RoomChangeSkipped>;

export const RoomChangesApplied = z
  .object({
    preview: z.boolean(),
    applied: z.array(RoomLinkDifference),
    skipped: z.array(RoomChangeSkipped),
    /** Other rooms whose size changes because a shared wall moves. */
    neighbours_changed: z.array(z.string().max(200)).max(50),
    /** The plan version after the call (unchanged on a preview or when nothing applied). */
    plan_version: version,
    link: PlanRoomLink,
  })
  .strict();
export type RoomChangesApplied = z.infer<typeof RoomChangesApplied>;

/**
 * `GET /design/projects/{id}/plan-link`: for the phone, on its own route so the strict project
 * responses installed builds parse do not change. 404 when the room has no plan.
 */
export const PlanLinkForDesign = z
  .object({
    link_id: id,
    plan_id: id,
    plan_title: z.string().max(200),
    room_name: z.string().max(200),
    plan_version: version,
    design_version: version,
    differences_count: z.number().int().min(0),
    /** The differences, when the plan or the room changed since the last review; else empty. */
    differences: z.array(RoomLinkDifference),
    needs_review: z.boolean(),
  })
  .strict();
export type PlanLinkForDesign = z.infer<typeof PlanLinkForDesign>;
