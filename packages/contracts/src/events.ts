import { z } from './zod';

/**
 * POST /events (08 §2.15; 13 §2): the client analytics catalogue. Every property has a strict
 * schema from the 13 §2.2 dictionary, so free text and personal data cannot be sent (13 §1.2).
 * Native amendments (MVP-D-114, D-P1-08): `platform` is android, ios or web (no PWA), and the
 * permission prompt's second stage is the operating system dialog (`system`, was `browser`).
 */
const id = z.uuid();
const count = z.number().int().nonnegative();
const role = z.enum(['homeowner', 'professional']);

/** Canonical screen ids (scope §5.2), e.g. A-04, H-32, ADM-03. */
export const ScreenId = z.string().regex(/^(A|H|P|M|N|ADM)-\d{2}$/);
const screenOrNull = ScreenId.nullable();

export const CLIENT_EVENT_PROPS = {
  screen_viewed: z.object({}).strict(),
  signup_started: z.object({ source_screen_id: screenOrNull }).strict(),
  otp_requested: z.object({ is_resend: z.boolean(), attempt_number: count }).strict(),
  otp_failed: z
    .object({
      error_code: z.enum(['OTP_INVALID', 'OTP_EXPIRED', 'OTP_LOCKED']),
      attempts_left: count.nullable(),
    })
    .strict(),
  push_permission_prompted: z
    .object({
      prompt_stage: z.enum(['soft', 'system']),
      trigger_event: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
    })
    .strict(),
  push_permission_result: z
    .object({
      prompt_stage: z.enum(['soft', 'system']),
      permission_result: z.enum(['granted', 'denied', 'dismissed', 'unsupported']),
    })
    .strict(),
  ho_onboarding_step_completed: z
    .object({
      step: z.enum(['intro', 'planning', 'stage', 'place']),
      step_index: z.number().int().min(1).max(7),
      is_skipped: z.boolean(),
      interest_category_ids: z.array(id).max(20).optional(),
      // homeowner_profiles.stage values are [MISSING] in the SRS; an identifier, never free text.
      stage: z
        .string()
        .regex(/^[a-z][a-z0-9_]{0,39}$/)
        .optional(),
      locality_id: id.nullable().optional(),
      budget_band_provided: z.boolean().optional(),
    })
    .strict(),
  ho_onboarding_completed: z.object({ steps_completed: count, steps_skipped: count }).strict(),
  pro_onboarding_step_completed: z
    .object({
      step: z.enum([
        'intro',
        'category',
        'area',
        'services',
        'portfolio',
        'verification',
        'preview',
      ]),
      step_index: z.number().int().min(1).max(7),
      category_id: id.optional(),
      additional_category_count: count.optional(),
      locality_count: count.optional(),
    })
    .strict(),
  category_opened: z
    .object({ category_id: id, source_screen_id: screenOrNull, result_count: count })
    .strict(),
  filter_applied: z
    .object({
      filter_keys: z.array(z.enum(['category', 'locality', 'years_min', 'availability'])).max(4),
      category_id: id.nullable(),
      locality_id: id.nullable(),
      years_min: z.number().int().min(0).max(70).nullable(),
      result_count: count,
    })
    .strict(),
  profile_viewed: z
    .object({ professional_id: id, source_screen_id: screenOrNull, viewer_role: role.nullable() })
    .strict(),
  verification_facts_opened: z.object({ professional_id: id }).strict(),
  portfolio_project_viewed: z
    .object({
      professional_id: id,
      project_id: id,
      image_count: count,
      source_screen_id: screenOrNull,
    })
    .strict(),
  conversation_opened: z
    .object({
      conversation_id: id,
      source_screen_id: screenOrNull,
      unread_count: count,
      viewer_role: role,
      is_read_only: z.boolean(),
    })
    .strict(),
  consultation_join_clicked: z
    .object({ consultation_id: id, viewer_role: role, minutes_to_start: z.number() })
    .strict(),
  notification_opened: z
    .object({
      notification_id: id,
      notification_key: z.string().regex(/^NTF-\d{2}$/),
      channel: z.enum(['in_app', 'push', 'email', 'sms']),
      minutes_since_sent: z.number().nonnegative(),
    })
    .strict(),
  updates_viewed: z.object({ item_count: count, has_new_items: z.boolean() }).strict(),
  error_shown: z
    .object({
      error_code: z.string().regex(/^[A-Z][A-Z0-9_]{2,40}$/),
      http_status: z.union([z.literal(0), z.number().int().min(400).max(599)]),
      surface: z.enum(['inline', 'banner', 'toast', 'full_screen']),
      is_retryable: z.boolean(),
    })
    .strict(),
} as const;

export type ClientEventName = keyof typeof CLIENT_EVENT_PROPS;
export const CLIENT_EVENT_NAMES = Object.keys(CLIENT_EVENT_PROPS) as ClientEventName[];

/**
 * The id property whose value is stored in `analytics_events.entity_id` (08 §2.15: "from the
 * event's main id prop").
 */
export const CLIENT_EVENT_ENTITY: Partial<Record<ClientEventName, string>> = {
  category_opened: 'category_id',
  profile_viewed: 'professional_id',
  verification_facts_opened: 'professional_id',
  portfolio_project_viewed: 'project_id',
  conversation_opened: 'conversation_id',
  consultation_join_clicked: 'consultation_id',
  notification_opened: 'notification_id',
};

/** One event as sent; `props` is checked against CLIENT_EVENT_PROPS[name] by the API. */
export const ClientEvent = z
  .object({
    event_id: id,
    name: z.string().min(1).max(60),
    schema_version: z.number().int().min(1),
    occurred_at: z.iso.datetime({ offset: true }),
    screen_id: ScreenId.optional(),
    platform: z.enum(['android', 'ios', 'web']).optional(),
    client_session_id: id.optional(),
    props: z.record(z.string(), z.unknown()),
  })
  .strict();
export type ClientEvent = z.infer<typeof ClientEvent>;

export const EventsBatch = z
  .object({ anonymous_id: id, events: z.array(ClientEvent).min(1).max(20) })
  .strict();
export type EventsBatch = z.infer<typeof EventsBatch>;

export const EventRejection = z.enum(['EVENT_NOT_ALLOWED', 'EVENT_INVALID', 'EVENT_DUPLICATE']);
export type EventRejection = z.infer<typeof EventRejection>;

export const EventsResult = z
  .object({
    results: z.array(
      z
        .object({
          event_id: id,
          status: z.enum(['accepted', 'rejected']),
          error_code: EventRejection.nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type EventsResult = z.infer<typeof EventsResult>;
