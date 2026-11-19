import { PlanFinding, PlanScene, PlanStatusStep } from './plan';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * BF-140 running DS-059 (0.100.0): sharing a plan. A view-only link (an unguessable token, shown once,
 * only its sha256 kept, revocable, optional expiry) and invitations by phone number to a role. Plans
 * are shared, not home projects (D-DS row). Every route is behind `features.plan_studio` and accepts
 * the web session; the shared read (`GET /plans/shared/:token`) needs no sign-in.
 */

/** Who a person is on a plan. `owner` is the plan's owner; the others come from an invitation. */
export const PlanRole = z.enum(['owner', 'editor', 'commenter', 'viewer']);
export type PlanRole = z.infer<typeof PlanRole>;

/** The roles an owner can give (never `owner`). */
export const PlanMemberRole = z.enum(['editor', 'commenter', 'viewer']);
export type PlanMemberRole = z.infer<typeof PlanMemberRole>;

export const PlanMemberStatus = z.enum(['invited', 'active', 'declined', 'removed', 'left']);
export type PlanMemberStatus = z.infer<typeof PlanMemberStatus>;

/** 32 random bytes as base64url, 43 characters (the design module's `ShareTokenParam` rule). */
export const PlanShareToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** The link life choices in the dialog (D-BF-1402): 7 days, 30 days (the default), or until stopped. */
export const PlanShareExpiry = z.enum(['7_days', '30_days', 'never']);
export type PlanShareExpiry = z.infer<typeof PlanShareExpiry>;
export const PLAN_SHARE_EXPIRY_DAYS: Record<PlanShareExpiry, number | null> = {
  '7_days': 7,
  '30_days': 30,
  never: null,
};

export const CreatePlanShare = z.object({ expiry: PlanShareExpiry.default('30_days') }).strict();
export type CreatePlanShare = z.infer<typeof CreatePlanShare>;

/** 201: the token is in this body once and never again. */
export const PlanShareCreated = z
  .object({ share_id: z.uuid(), token: PlanShareToken, expires_at: isoInstant.nullable() })
  .strict();
export type PlanShareCreated = z.infer<typeof PlanShareCreated>;

/** A live link as the owner sees it later: never the token. */
export const PlanShareLink = z
  .object({ id: z.uuid(), created_at: isoInstant, expires_at: isoInstant.nullable() })
  .strict();
export type PlanShareLink = z.infer<typeof PlanShareLink>;

/** A person on the plan. `phone_last4` only for a pending invite to a number with no account yet. */
export const PlanMember = z
  .object({
    id: z.uuid(),
    role: PlanMemberRole,
    status: PlanMemberStatus,
    first_name: z.string().nullable(),
    phone_last4: z
      .string()
      .regex(/^[0-9]{4}$/)
      .nullable(),
    pending_account: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type PlanMember = z.infer<typeof PlanMember>;

/** A conversation the plan was sent into (DS-061), as the owner sees it. */
export const PlanConversationShare = z
  .object({ id: z.uuid(), conversation_id: z.uuid(), created_at: isoInstant })
  .strict();
export type PlanConversationShare = z.infer<typeof PlanConversationShare>;

export const PlanShareList = z
  .object({
    links: z.array(PlanShareLink),
    members: z.array(PlanMember),
    conversations: z.array(PlanConversationShare),
    limits: z
      .object({ members_per_plan: z.number().int(), links_per_plan: z.number().int() })
      .strict(),
  })
  .strict();
export type PlanShareList = z.infer<typeof PlanShareList>;

export const InvitePlanMember = z
  .object({ phone: z.string().trim().min(10).max(20), role: PlanMemberRole })
  .strict();
export type InvitePlanMember = z.infer<typeof InvitePlanMember>;

export const UpdatePlanMember = z.object({ role: PlanMemberRole }).strict();
export type UpdatePlanMember = z.infer<typeof UpdatePlanMember>;

/** One plan shared with the caller (`GET /plans/shared-with-me`), open invitations included. */
export const SharedPlanSummary = z
  .object({
    member_id: z.uuid(),
    plan_id: z.uuid(),
    title: z.string(),
    role: PlanMemberRole,
    status: z.enum(['invited', 'active']),
    owner_first_name: z.string().nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type SharedPlanSummary = z.infer<typeof SharedPlanSummary>;
export const SharedPlanList = z.object({ items: z.array(SharedPlanSummary) }).strict();
export type SharedPlanList = z.infer<typeof SharedPlanList>;

/**
 * The read for a link holder or a conversation participant: the current version only. No owner
 * identity (a conversation read adds the owner's first name, which the professional already sees),
 * no version history, no member list.
 */
export const SharedPlan = z
  .object({
    title: z.string(),
    version: z.number().int().min(1),
    status: PlanStatusStep,
    scene: PlanScene,
    findings: z.array(PlanFinding),
    ladder: z.array(
      z.object({ step: PlanStatusStep, reached: z.boolean(), reason: z.string() }).strict(),
    ),
    updated_at: isoInstant,
  })
  .strict();
export type SharedPlan = z.infer<typeof SharedPlan>;

/** `limits.plan_shares` (seed 045, PROPOSED estimates). */
export const PlanShareLimitsSetting = z
  .object({
    members_per_plan: z.number().int().positive(),
    links_per_plan: z.number().int().positive(),
    invites_per_owner_per_day: z.number().int().positive(),
  })
  .strict();
export type PlanShareLimitsSetting = z.infer<typeof PlanShareLimitsSetting>;

// ---------------------------------------------------------------------------------------------
// DS-061: send a plan into a conversation with a professional.

export const SendPlanToConversation = z
  .object({
    conversation_id: z.uuid(),
    note: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type SendPlanToConversation = z.infer<typeof SendPlanToConversation>;

/** The professional's read of a plan sent into their conversation: the current version only. */
export const ConversationPlan = z
  .object({
    ...SharedPlan.shape,
    homeowner_first_name: z.string().nullable(),
    sent_version: z.number().int().min(1),
  })
  .strict();
export type ConversationPlan = z.infer<typeof ConversationPlan>;
