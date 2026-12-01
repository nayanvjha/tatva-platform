import { z } from 'zod';
import { PlanMemberRole, PlanMemberStatus } from './plan-share';
import { OutputLevel } from './output-level';
import { RedesignVersionKind } from './redesign-versions';

/**
 * EC-018 (0.114.0, TATVA-DOCS/36 Prompt 018; D-EC-15, D-EC-1801 to D-EC-1809): the first stage of
 * sharing and projects.
 *
 * Room redesigns: one chosen version shared as a view-only link that always ends (7 or 30 days,
 * D-EC-1802), or sent into one conversation with a professional (D-EC-1804). The person who opens it
 * sees that version only, with "Made with Tatva AI" kept (spec 6.11, 12.10 rule 4). Every failure to open
 * answers the same "This link is private or has expired" (spec 7.6, 12.11 rule 2). No phone number,
 * owner name or note is ever in a link holder's view; a professional sees the homeowner's first name.
 *
 * Approval: the project owner approves one version by name, and can withdraw it (D-EC-1806). Only a
 * signed-in person does this; AI never approves (spec 12.11 rule 3).
 *
 * Home projects: the people on a project with their roles (spec 12.11 rule 1, D-EC-1807), and a
 * checklist whose dates are only the ones the owner typed (EC-J-06, D-EC-1808).
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[<>]/.test(s), { message: 'no_markup' });

/** The words every failed open shows, whether the link never existed, ended or was stopped. */
export const SHARE_LINK_GONE_TEXT = 'This link is private or has expired';

// ---- room redesign shares --------------------------------------------------------------------

export const RedesignShareExpiry = z.enum(['7_days', '30_days']);
export type RedesignShareExpiry = z.infer<typeof RedesignShareExpiry>;
export const REDESIGN_SHARE_EXPIRY_DAYS: Record<RedesignShareExpiry, number> = {
  '7_days': 7,
  '30_days': 30,
};
/** Live links one project can have at a time (D-EC-1803). */
export const REDESIGN_LINKS_PER_PROJECT = 10;
/** How long the image addresses in a shared view work; the page reads them again after. */
export const REDESIGN_SHARED_URL_TTL_SECONDS = 600;
/** The web page a redesign link opens (public host). */
export const redesignSharedPath = (token: string) => `/shared/room/${token}`;
/** The professional's web page for a redesign sent into their conversation. */
export const redesignReceivedPath = (conversationId: string, shareId: string) =>
  `/rooms/received/${conversationId}/${shareId}`;

/** A link token: 32 random bytes as base64url (43 characters). */
export const RedesignShareToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `POST /rooms/versions/{versionId}/shares`: a new view-only link. 30 days unless chosen. */
export const CreateRedesignShare = z
  .object({ expiry: RedesignShareExpiry.default('30_days') })
  .strict();
export type CreateRedesignShare = z.input<typeof CreateRedesignShare>;

/** The token is in this answer once; only its hash is kept. */
export const RedesignShareCreated = z
  .object({
    id,
    version_id: id,
    token: RedesignShareToken,
    path: z.string().max(200),
    expires_at: isoInstant,
  })
  .strict();
export type RedesignShareCreated = z.infer<typeof RedesignShareCreated>;

export const RedesignApproval = z
  .object({
    version_id: id,
    version_number: z.number().int().min(1),
    approved_by_first_name: z.string().max(80).nullable(),
    approved_by_me: z.boolean(),
    approved_at: isoInstant,
  })
  .strict();
export type RedesignApproval = z.infer<typeof RedesignApproval>;

/** `GET /rooms/projects/{projectId}/sharing`: what is shared, with whom, and the approval. */
export const RedesignSharing = z
  .object({
    project_id: id,
    approval: RedesignApproval.nullable(),
    links: z.array(
      z
        .object({
          id,
          version_id: id,
          version_number: z.number().int().min(1),
          created_at: isoInstant,
          expires_at: isoInstant,
        })
        .strict(),
    ),
    conversations: z.array(
      z
        .object({
          id,
          version_id: id,
          version_number: z.number().int().min(1),
          conversation_id: id,
          professional_name: z.string().max(120).nullable(),
          created_at: isoInstant,
        })
        .strict(),
    ),
    limits: z.object({ links_per_project: z.number().int().min(1) }).strict(),
  })
  .strict();
export type RedesignSharing = z.infer<typeof RedesignSharing>;

/** `POST /rooms/versions/{versionId}/send`: into one conversation with a professional. */
export const SendRedesignVersion = z
  .object({ conversation_id: id, note: plainText(1000).optional() })
  .strict();
export type SendRedesignVersion = z.infer<typeof SendRedesignVersion>;

/** `POST /rooms/versions/{versionId}/approve`: a person's named approval; `confirm` must be true. */
export const ApproveRedesignVersion = z.object({ confirm: z.literal(true) }).strict();
export type ApproveRedesignVersion = z.infer<typeof ApproveRedesignVersion>;

/**
 * The stored snapshot of a `redesign` message (D-EC-1804). No client draws it yet: every app shows
 * the plain line with the web link; the card is kept for the phone card (Prompt 019).
 */
export const RedesignCardPayload = z
  .object({
    type: z.literal('redesign'),
    project_id: id,
    share_id: id,
    version_id: id,
    version_number: z.number().int().min(1),
    title: z.string().min(1).max(200),
    made_with_ai: z.boolean(),
  })
  .strict();
export type RedesignCardPayload = z.infer<typeof RedesignCardPayload>;

/**
 * `GET /rooms/shared/{token}` (anyone with the link) and, with `homeowner_first_name`, `GET
 * /rooms/received/{conversationId}/{shareId}` (the professional). One version only. `before_url`
 * is the person's own photo the version was made from (null for the photo itself). The URLs end at
 * `urls_expire_at`; the page asks again for new ones.
 */
export const SharedRedesign = z
  .object({
    project_title: z.string().max(200),
    version_number: z.number().int().min(1),
    kind: RedesignVersionKind,
    made_with_ai: z.boolean(),
    image_url: z.string().max(4000),
    before_url: z.string().max(4000).nullable(),
    urls_expire_at: isoInstant,
    created_at: isoInstant,
    /** True when the owner approved this version (their name is not shown to a link holder). */
    approved: z.boolean(),
    /**
     * Scenario 2 W1.01: the output level, derived on the server (`outputLevel`). 1 for a Tatva AI
     * picture; null for the person's own photo, which is not a design. Read by the web only.
     */
    output_level: OutputLevel.nullable(),
    output_level_reason: z.string().max(120).nullable(),
  })
  .strict();
export type SharedRedesign = z.infer<typeof SharedRedesign>;

export const ReceivedRedesign = SharedRedesign.extend({
  homeowner_first_name: z.string().max(80).nullable(),
  sent_at: isoInstant,
}).strict();
export type ReceivedRedesign = z.infer<typeof ReceivedRedesign>;

// ---- home projects: people and checklist -------------------------------------------------------

/** One person on a home project: the owner, or someone invited to one of its plans. */
export const HomeProjectPerson = z
  .object({
    /** W0.03: `professional` comes from the project's member list (`project_members`). */
    role: z.union([z.literal('owner'), z.literal('professional'), PlanMemberRole]),
    status: z.union([z.literal('owner'), PlanMemberStatus]),
    first_name: z.string().max(80).nullable(),
    /** Only for an invitation to a number with no account yet, and only to the owner. */
    phone_last4: z
      .string()
      .regex(/^\d{4}$/)
      .nullable(),
    is_me: z.boolean(),
    plans: z.array(z.object({ plan_id: id, title: z.string().max(200) }).strict()),
  })
  .strict();
export type HomeProjectPerson = z.infer<typeof HomeProjectPerson>;

/** `GET /home-projects/{id}/people`: the owner first, then each person once. */
export const HomeProjectPeople = z
  .object({ project_id: id, people: z.array(HomeProjectPerson) })
  .strict();
export type HomeProjectPeople = z.infer<typeof HomeProjectPeople>;

export const HOME_PROJECT_STEPS_MAX = 100;
const Who = plainText(60).refine((s) => !/\d{6,}/.test(s.replace(/[\s-]/g, '')), {
  message: 'no_phone_number',
});
const DueOn = z.iso.date();

export const HomeProjectStep = z
  .object({
    id,
    title: z.string().max(120),
    who: z.string().max(60).nullable(),
    due_on: DueOn.nullable(),
    done: z.boolean(),
    done_at: isoInstant.nullable(),
    done_by_first_name: z.string().max(80).nullable(),
    created_at: isoInstant,
  })
  .strict();
export type HomeProjectStep = z.infer<typeof HomeProjectStep>;

export const HomeProjectSteps = z
  .object({ project_id: id, items: z.array(HomeProjectStep), max: z.number().int() })
  .strict();
export type HomeProjectSteps = z.infer<typeof HomeProjectSteps>;

/** `POST /home-projects/{id}/steps`: a new step at the end. No date unless the owner types one. */
export const CreateHomeProjectStep = z
  .object({
    title: plainText(120),
    who: Who.nullable().optional(),
    due_on: DueOn.nullable().optional(),
  })
  .strict();
export type CreateHomeProjectStep = z.infer<typeof CreateHomeProjectStep>;

/** `PATCH /home-projects/{id}/steps/{stepId}`: change words, who, the date, or tick it done. */
export const UpdateHomeProjectStep = z
  .object({
    title: plainText(120).optional(),
    who: Who.nullable().optional(),
    due_on: DueOn.nullable().optional(),
    done: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'empty' });
export type UpdateHomeProjectStep = z.infer<typeof UpdateHomeProjectStep>;
