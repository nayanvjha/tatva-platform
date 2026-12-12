import { BriefCardPayload } from './ai';
import { BoardCardPayload } from './boards';
import { DocumentCardPayload } from './pro-tools';
import { EnquiryProjectShareInput, ProjectShareCardPayload } from './enquiry-project-share';
import { ProjectEventCardPayload } from './project-record';
import { CategoryRef, LocalityRef, PublicImage } from './refs';
import { z } from './zod';

/**
 * P9 Enquiry and messaging and P12 Call link in chat (08 §2.11; SRS ENQUIRY-001 to 009,
 * MSG-001 to 018, CONSULT-006; P9-PLAN §5). Text only: images are cut (MVP-D-119), so
 * `attachments` is always empty and `file_ids` is accepted only when absent or empty (D-P9-10).
 * Payloads never carry a phone number or email; message text never goes to logs, audit,
 * analytics or notifications (MSG-018).
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

// ---------------------------------------------------------------------------------------------
// Settings (07 §8.5, seed 001)

/** `limits.messaging` (ENQUIRY-002, 004, 007; MSG-003). `max_attachments` waits for images. */
export const MessagingLimitsSetting = z
  .object({
    enquiries_per_24h: z.number().int().min(1),
    messages_per_hour: z.number().int().min(1),
    min_first_message_chars: z.number().int().min(1).max(4000),
    max_attachments: z.number().int().min(0),
    reenquiry_after_days: z.number().int().min(0),
  })
  .strict();
export type MessagingLimitsSetting = z.infer<typeof MessagingLimitsSetting>;

/**
 * `consult.call_link_hosts` (CONSULT-006, 08 line 1855): exact hosts, or `*.host` for its
 * subdomains (D-P12-04).
 */
export const CallLinkHostsSetting = z
  .array(
    z
      .string()
      .min(3)
      .max(253)
      .regex(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/),
  )
  .min(1)
  .max(20);
export type CallLinkHostsSetting = z.infer<typeof CallLinkHostsSetting>;

// ---------------------------------------------------------------------------------------------
// Enums (07 §3.9, MVP-D-073)

export const ConversationStatus = z.enum(['new', 'active', 'declined', 'closed']);
export type ConversationStatus = z.infer<typeof ConversationStatus>;
export const ConversationOrigin = z.enum(['enquiry', 'consultation']);
export type ConversationOrigin = z.infer<typeof ConversationOrigin>;
/**
 * `board` since MB-3: a board shared into the conversation (posted by the server only). `brief`
 * since TB-3: a design brief shared by the homeowner (D-TB-29); sent only to a client that lists it
 * in `x-tatva-message-kinds`, else read as a `text` line (D-TB-31). `ai_image` is reserved for TB-5
 * and never sent yet. `document` since TB-11: a professional's sent document (D-TB-104), under the same
 * header rule as `brief`. `project_event` since PR-1: a change to a project record (D-PR1-05), under the
 * same header rule. `plan` since BF-140 (DS-061): a Plan Studio plan the homeowner sent, under the same
 * header rule. `project_share` since P2.5 (design parity 083 to 087): parts of a home project the
 * homeowner shared with the enquiry, under the same header rule.
 */
export const MessageKind = z.enum([
  'text',
  'system',
  'call_link',
  'board',
  'brief',
  'ai_image',
  'document',
  'project_event',
  'plan',
  'project_share',
]);
export type MessageKind = z.infer<typeof MessageKind>;
export const EnquiryDeclineReason = z.enum([
  'not_my_service',
  'outside_service_area',
  'fully_booked',
  'project_size_mismatch',
  'other',
]);
export type EnquiryDeclineReason = z.infer<typeof EnquiryDeclineReason>;

/** System lines (MSG-008, D-P9-23); the app owns the copy. */
export const SystemEventType = z.enum([
  'enquiry_declined',
  'enquiry_reopened',
  'professional_unavailable',
  'professional_available',
  'member_left',
]);
export type SystemEventType = z.infer<typeof SystemEventType>;

/**
 * Why the viewer cannot send (08 line 1767). `blocked` is the same for both people: it never says
 * who blocked whom (SRS §21.9, P10).
 */
export const ReadOnlyReason = z.enum([
  'blocked',
  'declined',
  'closed',
  'counterpart_unavailable',
  'account_suspended',
]);
export type ReadOnlyReason = z.infer<typeof ReadOnlyReason>;

/** `consultations` is cut and answers 400 (D-P9-09); `new` is for professionals only. */
export const ConversationFilter = z.enum(['all', 'new']);
export type ConversationFilter = z.infer<typeof ConversationFilter>;

// ---------------------------------------------------------------------------------------------
// Conversations

/** The other side, as the viewer may see it. Never a phone, email or user id (MSG-014). */
export const Counterpart = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('professional'),
      professional_id: id,
      slug: z.string(),
      display_name: z.string(),
      cover: PublicImage.nullable(),
      is_former_member: z.boolean(),
      available: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('homeowner'),
      name: z.string().nullable(),
      is_former_member: z.boolean(),
    })
    .strict(),
]);
export type Counterpart = z.infer<typeof Counterpart>;

/** `snippet` is at most 100 characters of a text message, null otherwise (D-P9-20). */
export const LastMessage = z
  .object({
    snippet: z.string().max(100).nullable(),
    kind: MessageKind,
    sender_is_me: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type LastMessage = z.infer<typeof LastMessage>;

export const ConversationSummary = z
  .object({
    id,
    status: ConversationStatus,
    origin: ConversationOrigin,
    counterpart: Counterpart,
    category: CategoryRef.nullable(),
    locality: LocalityRef.nullable(),
    last_message: LastMessage.nullable(),
    last_message_at: isoInstant.nullable(),
    unread_count: z.number().int().min(0),
    can_send: z.boolean(),
    /** The same reason as the detail's, for the M-01 "Blocked" pill (D-P10-15). */
    read_only_reason: ReadOnlyReason.nullable(),
    has_open_consultation: z.boolean(),
    created_at: isoInstant,
    /** When the current enquiry started: the reopening for a reopened pair (08 line 1747, "Waiting"). */
    enquiry_at: isoInstant,
  })
  .strict();
export type ConversationSummary = z.infer<typeof ConversationSummary>;

export const ConversationsQuery = z
  .object({
    filter: z.enum(['all', 'new', 'consultations']).optional(),
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type ConversationsQuery = z.infer<typeof ConversationsQuery>;

/** `unread_conversations` feeds the tab badge (D-P9-19); `new_total` the P-10 count (D-P9-35). */
export const ConversationList = z
  .object({
    data: z.array(ConversationSummary),
    next_cursor: z.string().nullable(),
    meta: z
      .object({
        unread_conversations: z.number().int().min(0),
        new_total: z.number().int().min(0).nullable(),
      })
      .strict(),
  })
  .strict();
export type ConversationList = z.infer<typeof ConversationList>;

export const DeclineInfo = z
  .object({
    reason_code: EnquiryDeclineReason,
    note: z.string().nullable(),
    declined_at: isoInstant,
  })
  .strict();
export type DeclineInfo = z.infer<typeof DeclineInfo>;

/**
 * 08 line 1767. Read receipts are left out (MSG-007 SHOULD), so `counterpart_last_read_at` is
 * null (D-P9-08); consultations are cut, so `consultations` is empty (D-P9-09).
 */
export const ConversationDetail = ConversationSummary.extend({
  declined: DeclineInfo.nullable(),
  reenquiry_after: isoInstant.nullable(),
  can_decline: z.boolean(),
  counterpart_last_read_at: z.null(),
  consultations: z.array(z.unknown()).max(0),
}).strict();
export type ConversationDetail = z.infer<typeof ConversationDetail>;

// ---------------------------------------------------------------------------------------------
// Messages

export const SystemEvent = z
  .object({ type: SystemEventType, reason_code: EnquiryDeclineReason.optional() })
  .strict();
export type SystemEvent = z.infer<typeof SystemEvent>;

/** A call link as the app shows it (P12). `replaced` when a newer link exists (D-P12-05). */
export const CallLink = z
  .object({ url: z.string().max(500), host_label: z.string(), replaced: z.boolean() })
  .strict();
export type CallLink = z.infer<typeof CallLink>;

/**
 * BF-140 (DS-061): the `plan` card, a snapshot frozen when sent. Never the scene, never a phone
 * number. `shared` is worked out at read time: false once the homeowner stops sharing or deletes the
 * plan ("The homeowner stopped sharing this plan"). `current_version` is the plan's version now, when
 * it is still shared, so the card can say "Updated since it was sent".
 */
export const PlanCardPayload = z
  .object({
    type: z.literal('plan'),
    plan_id: id,
    share_id: id,
    title: z.string().min(1).max(80),
    version: z.number().int().min(1),
    rooms_count: z.number().int().min(0),
    carpet_area_m2: z.number().min(0).nullable(),
    status: z.string().max(40),
    shared: z.boolean(),
    current_version: z.number().int().min(1).nullable(),
  })
  .strict();
export type PlanCardPayload = z.infer<typeof PlanCardPayload>;

export const MessageSender = z.enum(['me', 'counterpart', 'system']);
export type MessageSender = z.infer<typeof MessageSender>;

/**
 * Why a message is hidden (SRS C-27, D-P10-12): `under_review` while held after reports from
 * several members, `removed` after a staff decision (P14).
 */
export const MessageHiddenState = z.enum(['under_review', 'removed']);
export type MessageHiddenState = z.infer<typeof MessageHiddenState>;

/**
 * 08 line 1785. `body` only for a visible text message; `call_link` only for that kind;
 * `hidden` is moderation, with `hidden_state` saying why (P10, D-P10-12); `reported_by_me` when
 * the viewer has an open report on it (D-P10-25); `client_msg_id` on the viewer's own messages
 * only.
 */
export const Message = z
  .object({
    id,
    kind: MessageKind,
    sender: MessageSender,
    body: z.string().max(4000).nullable(),
    call_link: CallLink.nullable(),
    system_event: SystemEvent.nullable(),
    attachments: z.array(z.unknown()).max(0),
    hidden: z.boolean(),
    hidden_state: MessageHiddenState.nullable(),
    reported_by_me: z.boolean(),
    client_msg_id: id.nullable(),
    created_at: isoInstant,
    /**
     * MB-3: present only on `board` messages (D-MB3-03). Absent on every other kind, so builds
     * that parse `Message` strictly keep reading text, system and call-link messages.
     */
    card: BoardCardPayload.optional(),
    /**
     * TB-3: present only on `brief` messages, and only to a client that sends
     * `x-tatva-message-kinds: brief` (D-TB-31). Every other client reads a brief as a `text` message
     * and never sees this key, so strict parsers of `Message` keep working.
     */
    brief: BriefCardPayload.optional(),
    /**
     * TB-11: present only on `document` messages, and only to a client that sends
     * `x-tatva-message-kinds: document` (D-TB-104), as `brief` above.
     */
    document: DocumentCardPayload.optional(),
    /**
     * PR-1: present only on `project_event` messages, and only to a client that sends
     * `x-tatva-message-kinds: project_event` (D-PR1-05), as `brief` above. Other clients read the
     * fallback line as a `text` message.
     */
    project_event: ProjectEventCardPayload.optional(),
    /**
     * BF-140 (DS-061): present only on `plan` messages, and only to a client that sends
     * `x-tatva-message-kinds: plan`, as `brief` above. Other clients read the plain line as `text`.
     */
    plan: PlanCardPayload.optional(),
    /**
     * P2.5: present only on `project_share` messages, and only to a client that sends
     * `x-tatva-message-kinds: project_share`, as `brief` above.
     */
    project_share: ProjectShareCardPayload.optional(),
  })
  .strict();
export type Message = z.infer<typeof Message>;

/** Message kinds a client can draw beyond the four of MB-3, sent in `x-tatva-message-kinds` (D-TB-31). */
export const EXTRA_MESSAGE_KINDS = [
  'brief',
  'document',
  'project_event',
  'plan',
  'project_share',
] as const;

/** History by `cursor` (newest page first) or a poll by `since`, never both (D-P9-11). */
export const MessagesQuery = z
  .object({
    cursor: z.string().max(400).optional(),
    since: isoInstant.optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((q) => !(q.cursor && q.since), {
    message: 'cursor and since cannot be used together',
    path: ['since'],
  });
export type MessagesQuery = z.infer<typeof MessagesQuery>;

/** `server_time` is the `since` value for the next poll. */
export const MessageList = z
  .object({ data: z.array(Message), next_cursor: z.string().nullable(), server_time: isoInstant })
  .strict();
export type MessageList = z.infer<typeof MessageList>;

/** Images are cut: `file_ids` only absent or empty (D-P9-10). */
const noFiles = z.array(id).max(0).optional();

/**
 * 08 line 1727. The minimum length comes from `limits.messaging.min_first_message_chars` (20)
 * and is checked by the API, so the setting can change without a contract change.
 */
export const CreateConversation = z
  .object({
    professional_id: id,
    category_id: id.optional(),
    locality_id: id.optional(),
    first_message: z
      .object({ body: z.string().trim().min(1).max(4000), client_msg_id: id, file_ids: noFiles })
      .strict(),
    /**
     * A2 (D-A2-05): where M-03 was opened from; analytics only, never shown. `studio_design` is a
     * Studio design (ST-02, TC-2, D-TC-16). `studio_plan` is the Plan Studio's "Send to a Tatva
     * professional" (BF-140, DS-061).
     */
    origin: z.enum(['idea', 'studio_design', 'studio_plan']).optional(),
    /**
     * P2.5 (083 to 085): parts of one of the homeowner's home projects shared with this enquiry, in
     * the same transaction. Behind `features.enquiry_project_share`; refused while it is off.
     */
    project_share: EnquiryProjectShareInput.optional(),
  })
  .strict();
export type CreateConversation = z.infer<typeof CreateConversation>;

export const ConversationCreated = z
  .object({ conversation: ConversationDetail, message: Message })
  .strict();
export type ConversationCreated = z.infer<typeof ConversationCreated>;

/** A text message (default kind) or a call link (P12, professional only). */
export const SendMessage = z.union([
  z
    .object({
      kind: z.literal('text').optional(),
      body: z.string().trim().min(1).max(4000),
      client_msg_id: id,
      file_ids: noFiles,
    })
    .strict(),
  z
    .object({
      kind: z.literal('call_link'),
      url: z.string().trim().min(1).max(500),
      client_msg_id: id,
    })
    .strict(),
]);
export type SendMessage = z.infer<typeof SendMessage>;

export const MarkRead = z.object({ last_read_message_id: id }).strict();
export type MarkRead = z.infer<typeof MarkRead>;

/** The note is required for `other` (D-P9-04) and never leaves the thread. */
export const DeclineEnquiry = z
  .object({
    reason_code: EnquiryDeclineReason,
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((b) => b.reason_code !== 'other' || Boolean(b.note), {
    message: 'a note is required when the reason is other',
    path: ['note'],
  });
export type DeclineEnquiry = z.infer<typeof DeclineEnquiry>;

// ---------------------------------------------------------------------------------------------
// Error details (08 lines 176 to 227)

export const EnquiryLimitDetails = z
  .object({
    retry_after_s: z.number().int().min(0),
    resets_at: isoInstant,
    /** The limit that applies (`limits.messaging.enquiries_per_24h`), for the M-03 sentence. */
    limit: z.number().int().min(1),
  })
  .strict();
export const ConversationClosedDetails = z
  .object({
    reason: z.enum(['declined', 'closed', 'counterpart_unavailable']),
    reenquiry_after: isoInstant.nullable(),
  })
  .strict();
export const DeclineNotAllowedDetails = z.object({ current_status: ConversationStatus }).strict();

/** Which call-link rule failed (10 §5.4); the app maps each to the sheet's message. */
export const CallLinkRule = z.enum([
  'not_a_url',
  'https_only',
  'userinfo',
  'port',
  'ip_literal',
  'trailing_dot',
  'too_long',
  'host_not_allowed',
]);
export type CallLinkRule = z.infer<typeof CallLinkRule>;
export const CallLinkInvalidDetails = z.object({ rule: CallLinkRule }).strict();
