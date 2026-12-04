import { StudioLikeTarget, StudioPostKind } from './community';
import { ERROR_CODES } from './errors';
import { LibraryAssetStatus } from './library';
import { z } from './zod';
import { SITE_CTA_IDS, SITE_PAGE_KEYS, SITE_SECTION_KEYS } from './site';

/**
 * POST /events (08 §2.15; 13 §2): the client analytics catalogue. Every property has a strict
 * schema from the 13 §2.2 dictionary, so free text and personal data cannot be sent (13 §1.2).
 * Native amendments (MVP-D-114, D-P1-08): `platform` is android, ios or web (no PWA), and the
 * permission prompt's second stage is the operating system dialog (`system`, was `browser`).
 */
const id = z.uuid();
const count = z.number().int().nonnegative();
/**
 * A search chip key `kind:slug` (D-TC-61), as `ChipKey` in `studio.ts`; listed here to keep events
 * free of other modules. It refuses numbers, emails, URLs and free text.
 */
const chipKey = z
  .string()
  .max(60)
  .regex(
    /^(room|style|trade|area|material|furniture|lighting|feature|theme|colour_family):[a-z0-9]{1,48}(?:[_-][a-z0-9]{1,48}){0,8}$/,
  );
const role = z.enum(['homeowner', 'professional']);
/** Listed here, not imported from `verification.ts`, to keep events free of other modules. */
const verificationDocType = z.enum([
  'gov_photo_id',
  'gst_certificate',
  'trade_licence',
  'udyam_registration',
]);
const verificationReasonCode = z.enum([
  'document_unreadable',
  'document_expired',
  'document_mismatch',
  'document_missing',
  'document_type_not_accepted',
  'registration_not_found',
  'reference_unreachable',
  'reference_negative',
  'duplicate_account',
  'other',
]);

/**
 * Canonical screen ids (scope §5.2), e.g. A-04, H-32, ADM-03; C and B are Canvas and Boards
 * (MB-7); AI-01 and AI-10 are the AI screens the app already names (D-P15-06; 04 has no AI rows);
 * DS-01 to DS-05 are the design studio screens (26-AI-DESIGN-PLATFORM, D-AID-17). PR-01 to PR-14 are the
 * project record screens (Track A PR-1, D-PR1-18, D-PR1-37).
 */
// G-08 (0.142.0): `COL` for the phone collections screens. G-10 (0.143.0): `HP` for the phone
// project spine screens (HP-01 Projects, HP-02 a project, HP-03 Library).
export const ScreenId = z.string().regex(/^(A|H|P|M|N|ADM|C|B|AI|ST|DS|PR|COL|HP)-\d{2}$/);
const screenOrNull = ScreenId.nullable();

/** The app's own error codes for `error_shown` (no API answer behind them). */
export const CLIENT_ERROR_CODES = ['NETWORK', 'TIMEOUT', 'OFFLINE', 'UNEXPECTED_RESPONSE'] as const;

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
      /** D-P15-08: the A-08 triggers the app sends (`lib/push.ts` A08Trigger), never free text. */
      trigger_event: z.enum([
        'enquiry_sent',
        'verification_submitted',
        'first_enquiry_opened',
        'a19',
      ]),
    })
    .strict(),
  push_permission_result: z
    .object({
      prompt_stage: z.enum(['soft', 'system']),
      permission_result: z.enum(['granted', 'denied', 'dismissed', 'unsupported']),
    })
    .strict(),
  /** D-P15-05: only H-04 survives (the `/locality` sheet, step `place`). */
  ho_onboarding_step_completed: z
    .object({
      step: z.enum(['intro', 'planning', 'stage', 'place']),
      step_index: z.number().int().min(1).max(7),
      is_skipped: z.boolean(),
      interest_category_ids: z.array(id).max(20).optional(),
      /** D-P15-08: `homeowner_profiles.stage` values (HomeStage), never free text. */
      stage: z.enum(['planning', 'under_construction', 'furnishing']).optional(),
      locality_id: id.nullable().optional(),
      budget_band_provided: z.boolean().optional(),
    })
    .strict(),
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
  notification_opened: z
    .object({
      notification_id: id,
      notification_key: z.string().regex(/^NTF-\d{2}$/),
      channel: z.enum(['in_app', 'push', 'email', 'sms']),
      minutes_since_sent: z.number().nonnegative(),
    })
    .strict(),
  error_shown: z
    .object({
      /** D-P15-08: an API error code (`errors.ts`) or one of the app's own. */
      error_code: z.enum([...ERROR_CODES, ...CLIENT_ERROR_CODES]),
      http_status: z.union([z.literal(0), z.number().int().min(400).max(599)]),
      surface: z.enum(['inline', 'banner', 'toast', 'full_screen']),
      is_retryable: z.boolean(),
    })
    .strict(),
  /**
   * MB-7 Canvas and Boards (prompt 08 section 5.4; 21/12 section 1). Ids, counts and booleans only:
   * never the search text, a board name, a note or another member's id.
   */
  canvas_feed_viewed: z.object({ prefs_active: z.boolean(), widened: z.boolean() }).strict(),
  idea_opened: z
    .object({ idea_id: id, from: z.enum(['feed', 'search', 'related', 'board']) })
    .strict(),
  idea_saved: z.object({ idea_id: id, board_was_suggested: z.boolean() }).strict(),
  ideas_search_submitted: z
    .object({ chip_count: count, text_length: z.number().int().min(0).max(100) })
    .strict(),
  /**
   * A2 (D-A2-04): the study's names. The filter sheet's selection as counts per group, never the
   * values; the end of a feed or a search as the number of pages read.
   */
  ideas_filter_applied: z
    .object({
      room_count: count,
      style_count: count,
      trade_count: z.number().int().min(0).max(1),
      area_count: count,
      pairs_only: z.boolean(),
      with_text: z.boolean(),
    })
    .strict(),
  ideas_end_reached: z.object({ scope: z.enum(['feed', 'search']), pages: count }).strict(),
  board_opened: z.object({ board_id: id, item_count: count }).strict(),
  /** A4 (D-A4-19): B-04 opened; counts only. */
  board_canvas_opened: z.object({ board_id: id, placement_count: count }).strict(),
  /** A4 (D-A4-19): B-07 opened by the owner or by a recipient. */
  board_presented: z.object({ board_id: id, as_owner: z.boolean() }).strict(),
  prefs_set: z
    .object({
      style_count: z.number().int().min(0).max(3),
      room_count: z.number().int().min(0).max(3),
    })
    .strict(),
  prefs_cleared: z.object({}).strict(),
  /**
   * Design Studio Phase 1 (28-DESIGN-STUDIO doc 09 section 2). Ids, counts and booleans only: never
   * a category slug list, a title or a search text. Saves stay `idea_saved` and `board_item_added`.
   */
  studio_opened: z.object({ from: z.enum(['canvas', 'link']) }).strict(),
  studio_design_opened: z
    .object({
      design_id: id,
      /** TC-2 (TC2.5): `canvas` is a design tile in the one Canvas feed, `search` is ST-03. */
      from: z.enum(['feed', 'related', 'link', 'canvas', 'search']),
    })
    .strict(),
  studio_filter_applied: z
    .object({ category_set: z.boolean(), room_count: count, style_count: count })
    .strict(),
  /**
   * ST-03 (TC-2, TC2.5): counts only, never the text, as `ideas_search_submitted`. TC-4b (D-TC-71):
   * optional `scope`, so earlier builds' events still pass.
   */
  studio_search_submitted: z
    .object({
      chip_count: count,
      text_length: z.number().int().min(0).max(100),
      scope: z.enum(['designs', 'people']).optional(),
    })
    .strict(),
  /**
   * TC-4b search aids and the category page (D-TC-71). Positions, ids and enums only: never the
   * suggestion, the chip, the typed words or a business name.
   */
  studio_suggest_used: z.object({ position: z.number().int().min(0).max(19) }).strict(),
  studio_popular_used: z.object({ position: z.number().int().min(0).max(11) }).strict(),
  studio_related_used: z.object({ position: z.number().int().min(0).max(11) }).strict(),
  studio_people_opened: z.object({ position: z.number().int().min(0).max(999) }).strict(),
  /** TC-5b (D-TC-87): `detail` when opened from "See all" on ST-02 (schema version 2). */
  studio_category_opened: z
    .object({ category_id: id, from: z.enum(['feed', 'search', 'link', 'detail']) })
    .strict(),
  /**
   * TC-5b (D-TC-85): the furthest photo reached in ST-02's project viewer, sent once on closing it
   * after at least one swipe. A position only.
   */
  studio_carousel_swiped: z.object({ index: z.number().int().min(0).max(49) }).strict(),
  studio_facet_applied: z.object({ kind: z.enum(['material', 'colour']) }).strict(),
  /**
   * Design Studio community (community Phase 1, COMMUNITY_API_SPECIFICATION.md section 12). Ids,
   * counts, enums and booleans only: never a caption, a comment, a handle or a search text. Sent
   * once the phase that builds each screen ships; registered now so the hot file is touched once.
   */
  studio_feed_viewed: z
    .object({ tab: z.enum(['discover', 'following', 'foryou']), filtered: z.boolean() })
    .strict(),
  studio_post_opened: z
    .object({
      post_id: id,
      from: z.enum(['feed', 'profile', 'search', 'link', 'notification', 'board']),
    })
    .strict(),
  studio_post_created: z.object({ post_id: id, kind: StudioPostKind, photo_count: count }).strict(),
  studio_post_published: z.object({ post_id: id, kind: StudioPostKind }).strict(),
  studio_like_toggled: z
    .object({ target: StudioLikeTarget, target_id: id, liked: z.boolean() })
    .strict(),
  studio_comment_posted: z.object({ post_id: id, is_reply: z.boolean() }).strict(),
  studio_follow_toggled: z.object({ target_user_id: id, following: z.boolean() }).strict(),
  studio_shared: z
    .object({
      target: z.enum(['design', 'post', 'board', 'profile']),
      target_id: id,
      channel: z.enum(['system_sheet', 'copy_link', 'conversation']),
    })
    .strict(),
  /**
   * TC-6a (D-TC-97): "Not for me" on a tile or a detail, and its undo. Version 2: the Phase 1
   * placeholder `{ target, target_id }` was never sent by any build.
   */
  studio_hidden_item: z
    .object({
      item_kind: z.enum(['idea', 'design', 'post']),
      item_id: id,
      from: z.enum(['canvas', 'studio', 'search', 'related', 'category', 'detail']),
    })
    .strict(),
  studio_hidden_undo: z
    .object({ item_kind: z.enum(['idea', 'design', 'post']), item_id: id })
    .strict(),
  /** TC-15 (D-EV-03): the "Real projects only" choice changed, on ST-01 or ST-03. */
  studio_real_projects_toggled: z
    .object({ on: z.boolean(), from: z.enum(['feed', 'search']) })
    .strict(),
  /** TC-6a (D-TC-97): ST-05 saved; counts per axis only, never a tag name or id. */
  interests_saved: z
    .object({
      room_count: z.number().int().min(0).max(3),
      style_count: z.number().int().min(0).max(3),
      material_count: z.number().int().min(0).max(20),
      colour_family_count: z.number().int().min(0).max(20),
    })
    .strict(),
  studio_profile_viewed: z.object({ profile_user_id: id, is_own: z.boolean() }).strict(),
  studio_foryou_opted_in: z.object({ opted_in: z.boolean() }).strict(),
  /**
   * BF-160 (0.99.0, D-BF-1606, REVIEW): the "pack for my architect" ZIP was made and downloaded.
   * A client event (the pack is made in the browser, signed in or not), named to sit with the
   * server's `plan_sheets_requested`. Counts and a flag only: no plan id, name or content.
   */
  plan_pack_downloaded: z
    .object({
      level_count: z.number().int().min(0).max(50),
      has_sheets: z.boolean(),
      file_count: z.number().int().min(0).max(500),
    })
    .strict(),
  /**
   * BF-151 (0.104.0, D-BF-1515, REVIEW): the phone app's read-only plan viewer. Ids and enums only:
   * never a plan title, room name or the words typed in the sheet.
   */
  plan_app_viewer_opened: z
    .object({ plan_id: id, from: z.enum(['list', 'link']), ask: z.boolean() })
    .strict(),
  /** One question in "Ask about this plan": what kind of answer it got, never the words. */
  plan_app_question_asked: z
    .object({
      plan_id: id,
      answer: z.enum([
        'explain_room',
        'room_size',
        'why_marked',
        'vastu',
        'change_on_laptop',
        'refusal',
        'other_answer',
        'not_understood',
      ]),
    })
    .strict(),
  /**
   * G-03: a click on a public web navigation link (header, menu sheet, footer, the home choices or
   * the member shell). Which link, by a fixed key, and where it sat; never the address.
   */
  site_nav_clicked: z
    .object({
      item: z.enum([
        'home',
        'ideas',
        'products',
        'professionals',
        'studio_tools',
        'plan_studio',
        'redesign',
        'design_room',
        'help',
        'sign_in',
        'start_designing',
        'projects',
        'library',
        'notifications',
        'account',
        'privacy',
        'terms',
        'app_store',
        'google_play',
        // G-04 (0.138.0): the editorial website's pages.
        'studio_page',
        'product',
        'ai',
        'pricing',
        'search',
        // G-07 (0.141.0)
        'collections',
      ]),
      placement: z.enum(['header', 'menu', 'footer', 'home', 'member_rail', 'member_bar']),
    })
    .strict(),
  /** G-03: a share link opened on the web, by kind, and whether it showed or was private/expired. Never the token. */
  share_link_opened: z
    .object({
      kind: z.enum(['plan', 'room', 'design']),
      result: z.enum(['shown', 'gone']),
    })
    .strict(),
  /**
   * G-04: a section of the editorial website came into view (once per page view). Which page and
   * section, by fixed key; never the address or anything the visitor typed.
   */
  site_section_viewed: z
    .object({
      page: z.enum(SITE_PAGE_KEYS),
      section: z.enum(SITE_SECTION_KEYS),
    })
    .strict(),
  /** G-04: a call to action on the editorial website, by fixed CTA id and page. */
  site_cta_clicked: z
    .object({
      page: z.enum(SITE_PAGE_KEYS),
      cta: z.enum(SITE_CTA_IDS),
    })
    .strict(),
  /** G-04: the Daylight / Evening toggle on the homepage scene was used. */
  site_toggle_used: z.object({ mood: z.enum(['daylight', 'evening']) }).strict(),
  /** G-04: the before and after slider was dragged (once per page view), on which page. */
  site_compare_dragged: z.object({ page: z.enum(SITE_PAGE_KEYS) }).strict(),
  /** G-07: a collection, family or node listing opened, by kind; never the address. */
  collection_viewed: z.object({ kind: z.enum(['home', 'family', 'node', 'collection']) }).strict(),
  /** G-07: a design detail page opened, by source. */
  design_viewed: z.object({ source: z.enum(['professional', 'library', 'ai_concept']) }).strict(),
  /** G-07: a design saved to a board from collections. */
  design_saved: z.object({ new_board: z.boolean() }).strict(),
  /**
   * G-07: a collections filter or sort applied, by which control; never the value typed. Named
   * `collection_filter_applied` because `filter_applied` is the professionals discovery event.
   */
  collection_filter_applied: z
    .object({
      filter: z.enum([
        'node',
        'style',
        'colour',
        'material',
        'room_size',
        'bhk',
        'home_type',
        'real_only',
        'hide_ai',
        'sort',
      ]),
    })
    .strict(),
  /** G-12: a masked edit was sent from the Studio, by action; never the words or the picture. */
  studio_mask_edit_started: z.object({ kind: z.enum(['edit', 'remove']) }).strict(),
  /** G-14: an item placed on a canvas from the import panel, by tab; never the item. */
  canvas_import_used: z
    .object({
      tab: z.enum([
        'collections',
        'studio',
        'uploads',
        'catalogue',
        'plans',
        'project_assets',
        'boards',
      ]),
    })
    .strict(),
  /** G-14: Present mode opened, with the number of frames shown. */
  canvas_present_started: z.object({ frames: z.number().int().min(0).max(500) }).strict(),
  /** G-14: a Studio version sent to a canvas, new or existing. */
  studio_sent_to_canvas: z.object({ target: z.enum(['new', 'existing']) }).strict(),
  /** G-15: an export asked for, by format and scope kind. */
  canvas_exported: z
    .object({
      format: z.enum(['png', 'jpg', 'pdf']),
      scope: z.enum(['board', 'frames', 'selection']),
    })
    .strict(),
  /** G-15: a comment posted, new thread or reply; never the words. */
  canvas_comment_added: z.object({ kind: z.enum(['thread', 'reply']) }).strict(),
  /** G-15: a share link made, by role. */
  canvas_shared: z.object({ role: z.enum(['viewer', 'commenter']) }).strict(),
  /** G-07: a public link copied or shared, by what was shared. */
  share_link_copied: z
    .object({ target: z.enum(['design', 'collection']), method: z.enum(['copy', 'native']) })
    .strict(),
} as const;

export type ClientEventName = keyof typeof CLIENT_EVENT_PROPS;
export const CLIENT_EVENT_NAMES = Object.keys(CLIENT_EVENT_PROPS) as ClientEventName[];

/**
 * The id property whose value is stored in `analytics_events.entity_id` (08 §2.15: "from the
 * event's main id prop").
 */
export const CLIENT_EVENT_ENTITY: Partial<Record<ClientEventName, string>> = {
  plan_app_viewer_opened: 'plan_id',
  plan_app_question_asked: 'plan_id',
  category_opened: 'category_id',
  profile_viewed: 'professional_id',
  verification_facts_opened: 'professional_id',
  portfolio_project_viewed: 'project_id',
  conversation_opened: 'conversation_id',
  notification_opened: 'notification_id',
  idea_opened: 'idea_id',
  idea_saved: 'idea_id',
  board_opened: 'board_id',
  board_canvas_opened: 'board_id',
  board_presented: 'board_id',
  studio_design_opened: 'design_id',
  studio_category_opened: 'category_id',
  studio_post_opened: 'post_id',
  studio_post_created: 'post_id',
  studio_post_published: 'post_id',
  studio_like_toggled: 'target_id',
  studio_comment_posted: 'post_id',
  studio_follow_toggled: 'target_user_id',
  studio_shared: 'target_id',
  studio_hidden_item: 'item_id',
  studio_hidden_undo: 'item_id',
  studio_profile_viewed: 'profile_user_id',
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

/**
 * Server events (13 §2; D-P6-06): written by the API inside the business transaction with
 * `source = server`. Ids, counts and booleans only: never a title, description, caption, URL or
 * file id (13 §2.3, SRS §13.7). `source_screen_id` is a screen id such as P-05, never free text.
 */
/** D-P15-08: a campaign token; never a run of 7 or more digits (a phone number fragment). */
const utmToken = z
  .string()
  .regex(/^[a-z0-9_-]{1,40}$/)
  .refine((v) => !/\d{7,}/.test(v), 'digits')
  .nullable();
const searchProps = z
  .object({
    query_length: count,
    matched_kind: z.enum(['category', 'locality', 'professional_name', 'service', 'none']),
    matched_category_id: id.nullable(),
    matched_service_id: id.nullable(),
    matched_locality_id: id.nullable(),
    category_id: id.nullable(),
    locality_id: id.nullable(),
    years_min: z.union([z.literal(3), z.literal(5), z.literal(10)]).nullable(),
    result_count: count,
  })
  .strict();

export const SERVER_EVENT_PROPS = {
  /**
   * P15 account events (13 §2.3.1; 7.8). Written by the API in the business transaction; never
   * the phone, the code or an IP (13 §1.2).
   */
  otp_verified: z.object({ is_new_account: z.boolean(), attempt_number: count }).strict(),
  signup_completed: z.object({ role }).strict(),
  login_completed: z.object({ is_in_deletion_grace: z.boolean() }).strict(),
  logout: z.object({}).strict(),
  consent_recorded: z
    .object({
      notice_kind: z.enum(['privacy', 'terms', 'ai_processing']),
      /**
       * The notice version as seeded ("1.2", "0.0-placeholder", "ai-processing-0"): a lowercase
       * identifier with a letter or a dot, never a run of 7 or more digits (the no-PII gate).
       */
      notice_version: z
        .string()
        .regex(/^[a-z0-9][a-z0-9.-]{0,39}$/)
        .refine((v) => /[a-z.]/.test(v) && !/\d{7,}/.test(v), 'version'),
      consent_action: z.enum(['given', 'declined', 'withdrawn']),
      purposes: z
        .array(
          z.enum([
            'account',
            'profile',
            'messaging',
            'notifications',
            'analytics',
            'ai_processing',
            'terms_acceptance',
          ]),
        )
        .max(10),
      is_reprompt: z.boolean(),
    })
    .strict(),
  role_selected: z.object({ role, is_first_role: z.boolean() }).strict(),
  role_switched: z.object({ from_role: role, to_role: role }).strict(),
  /** `has_open_consultations` is always false while consultations are cut (MVP-D-119). */
  deletion_requested: z
    .object({
      grace_days: count,
      has_open_consultations: z.boolean(),
      is_professional: z.boolean(),
    })
    .strict(),
  deletion_cancelled: z.object({ days_into_grace: count }).strict(),
  /**
   * P15 professional events (13 §2.3.3). `fields_changed` names keys, never values; agent-created
   * profiles do not exist (SC-30 cut), so `is_agent_created` is false.
   */
  profile_completed: z
    .object({
      professional_id: id,
      category_id: id,
      days_since_created: count,
      is_agent_created: z.boolean(),
    })
    .strict(),
  pro_profile_edited: z
    .object({
      professional_id: id,
      fields_changed: z
        .array(
          z.enum([
            'display_name',
            'business_name',
            'headline',
            'bio',
            'years_experience',
            'primary_category',
            'additional_categories',
            'localities',
            'services',
            'cover',
            'contact_preferences',
            'other',
          ]),
        )
        .min(1)
        .max(12),
      review_required: z.boolean(),
    })
    .strict(),
  portfolio_created: z
    .object({
      professional_id: id,
      project_id: id,
      has_locality: z.boolean(),
      ai_edited: z.boolean(),
      source_screen_id: screenOrNull,
    })
    .strict(),
  portfolio_image_added: z
    .object({
      professional_id: id,
      project_id: id,
      image_count_after: count,
      is_held_for_review: z.boolean(),
      is_pair: z.boolean(),
    })
    .strict(),
  portfolio_published: z
    .object({
      professional_id: id,
      project_id: id,
      image_count: count,
      is_first_published: z.boolean(),
      days_since_created: count,
      rights_confirmed: z.boolean(),
    })
    .strict(),
  portfolio_hidden: z
    .object({ professional_id: id, project_id: id, is_moderation: z.boolean() })
    .strict(),
  portfolio_deleted: z
    .object({ professional_id: id, project_id: id, was_published: z.boolean() })
    .strict(),
  /** P7 (13 §2.3): the owner submits or resubmits. Document types only, never a number. */
  verification_submitted: z
    .object({
      professional_id: id,
      case_id: id,
      doc_types: z.array(verificationDocType).max(10),
      is_resubmission: z.boolean(),
      category_id: id,
      requires_registration: z.boolean(),
    })
    .strict(),
  /** P7: a staff decision. Staff actor, never forwarded (D-P7-35). */
  verification_decided: z
    .object({
      case_id: id,
      professional_id: id,
      outcome: z.enum(['verified', 'needs_more', 'rejected']),
      reason_codes: z.array(verificationReasonCode).max(20),
      docs_needing_action: count,
      coa_checked: z.boolean(),
      hours_since_submitted: count,
    })
    .strict(),
  /** P7: the professional became (or became again) verified. System actor. */
  professional_verified: z
    .object({
      professional_id: id,
      category_id: id,
      locality_count: count,
      is_first_verification: z.boolean(),
      hours_since_submitted: count,
    })
    .strict(),
  /**
   * P8 (13 §2.3.4): first page of a filter or text search, never `count_only` or later pages.
   * The text is never stored: only its length (13 §1.3). `query_length` is 0 for the GET.
   */
  search_performed: searchProps,
  /** P8: the same request when `result_count` is 0, in addition to `search_performed`. */
  search_no_results: searchProps.extend({ suggestion_count: count }).strict(),
  /** P8 (13 §2.3.11): `POST /leads` returned 201. Guest, never forwarded; no personal data. */
  lead_submitted: z
    .object({
      lead_kind: z.enum(['pro_interest', 'homeowner_interest', 'category_waitlist', 'contact']),
      category_id: id.nullable(),
      locality_id: id.nullable(),
      utm_source: utmToken,
      utm_medium: utmToken,
      utm_campaign: utmToken,
    })
    .strict(),
  /**
   * P9 (13 §2.3.5): `POST /conversations` returned 201 (new or reopened) or 200 (appended).
   * Never the message text (13 §1.2). `attachment_count` is 0 while images are cut.
   */
  enquiry_created: z
    .object({
      conversation_id: id,
      professional_id: id,
      category_id: id.nullable(),
      locality_id: id.nullable(),
      is_new_conversation: z.boolean(),
      attachment_count: count,
      /** A2 (D-A2-05): set only when M-03 was opened from an idea (C-02) or a design (ST-02, D-TC-16). */
      origin: z.enum(['idea', 'studio_design', 'studio_plan']).optional(),
    })
    .strict(),
  /** P9: a message was stored (a replay does not fire). No body, length or content flag. */
  message_sent: z
    .object({
      conversation_id: id,
      sender_role: role,
      attachment_count: count,
      is_first_reply: z.boolean(),
      seconds_since_enquiry: count.nullable(),
    })
    .strict(),
  /** P9: the professional declined. `has_note` only, never the note. */
  enquiry_declined: z
    .object({
      conversation_id: id,
      professional_id: id,
      reason_code: z.enum([
        'not_my_service',
        'outside_service_area',
        'fully_booked',
        'project_size_mismatch',
        'other',
      ]),
      has_note: z.boolean(),
      hours_since_enquiry: count,
    })
    .strict(),
  /** P11 (13 line 260): a member changed a push group; never quiet hours (cut). */
  notification_pref_changed: z
    .object({
      notification_key: z.enum(['messages', 'security', 'account', 'verification', 'safety']),
      /** W4.05 adds email, W4.06 sms. */
      channel: z.enum(['push', 'email', 'sms']),
      enabled: z.boolean(),
    })
    .strict(),
  /** P11 (13 line 337): the worker's attempt outcome per delivery; never a title, body or token. */
  notification_sent: z
    .object({
      notification_id: id,
      notification_key: z.string().regex(/^NTF-\d{2}$/),
      /** W4.05 adds email and W4.06 sms, which have no platform. */
      channel: z.enum(['push', 'email', 'sms']),
      platform: z.enum(['android', 'ios']).optional(),
      outcome: z.enum(['sent', 'failed', 'suppressed', 'retry']),
      attempt_number: z.number().int().min(1).max(4),
    })
    .strict(),
  /** P10 (13 line 328): never the blocked person's id. */
  block_created: z
    .object({ source_screen_id: screenOrNull, blocker_role: role.nullable() })
    .strict(),
  /** P10 (13 line 329). */
  block_removed: z.object({}).strict(),
  /** P10 (13 line 330): never the target id or the note. */
  report_created: z
    .object({
      report_id: id,
      target_type: z.enum([
        'user',
        'message',
        'portfolio_project',
        'portfolio_image',
        'board',
        'ai_output',
        // TC-15 (D-EV-01): version 2.
        'library_design',
        // BF-140 / DS-060: version 3.
        'plan_comment',
        // Scenario 2 W4.01: an added value.
        'project',
      ]),
      reason: z.enum(['spam', 'abuse', 'fake', 'copyright', 'inappropriate', 'other']),
      has_note: z.boolean(),
      source_screen_id: screenOrNull,
    })
    .strict(),
  /** MB-3: never the board name. */
  board_created: z.object({ board_id: id, has_room: z.boolean() }).strict(),
  /** MB-3: the kind only, never the note text or the swatch name. */
  board_item_added: z
    .object({
      board_id: id,
      /** TC-15 (D-EV-02): `library_design`, version 2. EC-019 (D-EC-1902): `product`, version 3. */
      kind: z.enum(['idea', 'note', 'colour_swatch', 'library_design', 'product']),
      suggested: z.boolean(),
    })
    .strict(),
  /** MB-3: a board shared into one conversation. */
  board_shared: z.object({ board_id: id, conversation_id: id }).strict(),
  /** MB-3: a recipient opened a shared board (B-06). */
  shared_board_opened: z.object({ board_id: id, conversation_id: id }).strict(),
  /** A3 (D-A3-19): the owner stopped sharing a board in one conversation. */
  board_share_revoked: z.object({ board_id: id, conversation_id: id }).strict(),
  /** A3 (D-A3-19): the kind only, never the note text or the swatch name. */
  /** A4 (D-A4-19): a canvas save; counts only, never label text. */
  board_canvas_saved: z.object({ board_id: id, placement_count: count }).strict(),
  /** A4 (D-A4-31): a PDF export requested (B-07). */
  board_export_requested: z
    .object({ board_id: id, include_sources: z.boolean(), include_notes: z.boolean() })
    .strict(),
  /** A4 (D-A4-31): a ready PDF was handed to the phone and deleted from Tatva. */
  board_export_delivered: z.object({ board_id: id, page_count: count }).strict(),
  board_item_removed: z
    .object({
      board_id: id,
      kind: z.enum([
        'idea',
        'product',
        'ai_design',
        'own_photo',
        'note',
        'colour_swatch',
        'material_swatch',
        'label',
        // TC-15 (D-EV-02): version 2.
        'library_design',
      ]),
    })
    .strict(),
  /**
   * TC-15 (D-EV-04): an item note was set, changed or cleared; the item's kind and whether a note
   * is left, never the text.
   */
  board_item_noted: z
    .object({
      board_id: id,
      kind: z.enum([
        'idea',
        'product',
        'ai_design',
        'own_photo',
        'note',
        'colour_swatch',
        'material_swatch',
        'label',
        'library_design',
      ]),
      has_note: z.boolean(),
    })
    .strict(),
  /**
   * MB-7 (21/12 M-03 denominator): one row per Ideas feed page served, never per tile. Counts and
   * booleans only. `cursor_depth` is 0 for the first page.
   */
  idea_impression: z
    .object({
      page_size: count,
      prefs_active: z.boolean(),
      widened: z.boolean(),
      cursor_depth: count,
    })
    .strict(),
  /** MB-7 (21/12 M-02): the first page of an Ideas search; never the text. */
  ideas_search_results: z.object({ result_count: count, chip_count: count }).strict(),
  /** TC-2 (D-TC-13): the first page of a Studio search; never the text. */
  studio_search_results: z.object({ result_count: count, chip_count: count }).strict(),
  /**
   * TC-4b (D-TC-66): the chip keys a first search page used (Ideas, Studio search and find), for
   * J-37's popular and related chips. Dictionary keys only (`kind:slug`); never the text.
   */
  search_chips_used: z
    .object({
      surface: z.enum(['ideas', 'studio']),
      chip_keys: z.array(chipKey).min(1).max(12),
    })
    .strict(),
  /** Design Studio Phase 1: one row per Studio feed page served, never per tile. */
  studio_feed_served: z
    .object({ page_size: count, cursor_depth: count, filtered: z.boolean() })
    .strict(),
  /**
   * Design Studio community (community Phase 1). Staff or worker decisions on member posts and on
   * library assets are kept inside Tatva (never forwarded); a notification batch counts items only.
   */
  studio_post_moderated: z
    .object({
      post_id: id,
      decision: z.enum(['approved', 'hidden', 'removed', 'restored']),
      is_from_report: z.boolean(),
    })
    .strict(),
  library_asset_transitioned: z
    .object({ asset_id: id, from_status: LibraryAssetStatus, to_status: LibraryAssetStatus })
    .strict(),
  studio_notification_batched: z
    .object({
      group: z.enum(['likes', 'comments', 'follows', 'credits']),
      item_count: count,
    })
    .strict(),
  /**
   * P14 staff events (13 §2.3.10 and §2.3.7): written with a staff actor, never forwarded
   * (`analytics_staff_ck`). Notes, emails and phone numbers are never props.
   */
  admin_login: z.object({ is_first_2fa_enrolment: z.boolean() }).strict(),
  user_suspended: z
    .object({
      subject_user_id: id,
      reason_code: z.enum([
        'fake_identity',
        'abuse',
        'spam',
        'copyright_repeat',
        'fraud_suspected',
        'verification_revoked',
        'other',
      ]),
      is_from_report: z.boolean(),
      is_professional: z.boolean(),
    })
    .strict(),
  user_reinstated: z.object({ subject_user_id: id, days_suspended: count }).strict(),
  report_decided: z
    .object({
      report_id: id,
      target_type: z.enum([
        'user',
        'message',
        'portfolio_project',
        'portfolio_image',
        'board',
        'ai_output',
        // TC-15 (D-EV-01): version 2.
        'library_design',
        // BF-140 / DS-060: an added value (staff hides of a plan comment are DS-066).
        'plan_comment',
        // Scenario 2 W4.01: an added value (a job is never hidden).
        'project',
      ]),
      reason: z.enum(['spam', 'abuse', 'fake', 'copyright', 'inappropriate', 'other']),
      action: z.enum(['dismiss', 'hide', 'warn', 'suspend']),
      hours_since_created: count,
    })
    .strict(),
  /** Staff (CLI `data:resolve`) or the worker (`resolved_by = system`); 13 §2.3.10. */
  data_request_resolved: z
    .object({
      request_id: id,
      kind: z.enum(['deletion', 'export']),
      resolution: z.enum([
        'completed',
        'cancelled',
        'resume',
        'legal_hold',
        'completed_manually',
        'regenerated',
      ]),
      resolved_by: z.enum(['staff', 'system']),
      days_open: count,
    })
    .strict(),
  // Project record, Track A PR-1 (D-PR1-04 to D-PR1-22): ids, versions and counts only; never an amount,
  // a title, payment terms or a reason.
  project_created: z.object({ project_id: id, conversation_id: id }).strict(),
  estimate_sent: z
    .object({ project_id: id, version: z.number().int().min(1), line_count: count })
    .strict(),
  estimate_accepted: z.object({ project_id: id, version: z.number().int().min(1) }).strict(),
  estimate_declined: z.object({ project_id: id, version: z.number().int().min(1) }).strict(),
  // Scenario 2 W4.04 agreed milestones: ids only; never an amount, a title, a date or a reason.
  milestone_submitted: z.object({ project_id: id, milestone_id: id }).strict(),
  milestone_confirmed: z.object({ project_id: id, milestone_id: id }).strict(),
  milestone_date_moved: z.object({ project_id: id, milestone_id: id }).strict(),
  // Scenario 2 W4.01: the snag list (ids and the kind only; never a title or text).
  issue_raised: z
    .object({ project_id: id, issue_id: id, kind: z.enum(['snag', 'issue']) })
    .strict(),
  issue_fixed: z.object({ project_id: id, issue_id: id }).strict(),
  issue_accepted: z.object({ project_id: id, issue_id: id }).strict(),
  issue_reopened: z.object({ project_id: id, issue_id: id }).strict(),
  // Scenario 2 W4.02: structured handover and the handover pack (ids only; never a note or a title).
  handover_requested: z.object({ project_id: id }).strict(),
  handover_withdrawn: z.object({ project_id: id }).strict(),
  project_export_requested: z.object({ project_id: id, export_id: id }).strict(),
  // Scenario 2 W4.03: the homeowner accepted handover and the job closed (ids only).
  project_closed: z.object({ project_id: id, approval_id: id }).strict(),
  estimate_change_sent: z
    .object({
      project_id: id,
      version: z.number().int().min(2),
      lines_added: count,
      lines_removed: count,
      lines_changed: count,
    })
    .strict(),
  project_cancelled: z
    .object({
      project_id: id,
      cancel_code: z.enum(['by_homeowner', 'by_professional', 'account_closed']),
      from_status: z.enum(['proposed', 'active']),
    })
    .strict(),
  // DS-063 (D-DS-256): drawing sheets made on the server. Ids, enums and counts only, never a plan
  // or room name. The `plan_` prefix keeps them apart from the community `studio_*` events.
  plan_sheets_requested: z
    .object({ plan_id: id, paper: z.enum(['A4', 'A3']), level_count: count })
    .strict(),
  plan_sheets_delivered: z.object({ plan_id: id, page_count: count }).strict(),
  // BF-140 (DS-059 to DS-061): sharing, comments and sending a plan. Ids and enums only: never a
  // plan title, a phone number, a token or any comment text.
  plan_share_link_created: z
    .object({ plan_id: id, expiry: z.enum(['7_days', '30_days', 'never']) })
    .strict(),
  plan_share_link_revoked: z.object({ plan_id: id }).strict(),
  plan_member_invited: z
    .object({
      plan_id: id,
      role: z.enum(['editor', 'commenter', 'viewer', 'professional']),
      pending_account: z.boolean(),
    })
    .strict(),
  plan_comment_created: z
    .object({ plan_id: id, anchor: z.enum(['element', 'point', 'plan']), reply: z.boolean() })
    .strict(),
  plan_sent_to_professional: z.object({ plan_id: id, conversation_id: id }).strict(),
  // BF-141 (DS-054, DS-055, names PROPOSED): review, site visit and approval. Ids, versions and
  // enums only: never a name, a registration number, a phone number or any comment text.
  plan_review_requested: z
    .object({ plan_id: id, review_id: id, version: z.number().int().min(1) })
    .strict(),
  plan_review_submitted: z
    .object({
      plan_id: id,
      review_id: id,
      version: z.number().int().min(1),
      outcome: z.enum(['no_concerns', 'minor_concerns', 'major_concerns']),
    })
    .strict(),
  plan_site_visit_recorded: z
    .object({
      plan_id: id,
      visit_id: id,
      result_version: z.number().int().min(1),
      verified_count: count,
      outside_count: count,
    })
    .strict(),
  plan_execution_approved: z
    .object({ plan_id: id, version: z.number().int().min(1), party: z.enum(['owner', 'reviewer']) })
    .strict(),
  // G-10 (0.143.0): the project spine. Ids and enums only: never a title, a phone number or a name.
  project_asset_added: z
    .object({
      project_id: id,
      kind: z.enum([
        'file',
        'studio_design',
        'library_asset',
        'redesign_version',
        'ai_output',
        'plan_version',
        'canvas_document',
        'video_job',
        'board',
        'product',
        'design_version',
      ]),
      source: z.enum([
        'upload',
        'collection',
        'studio',
        'canvas',
        'plan',
        'video',
        'catalogue',
        'board',
      ]),
    })
    .strict(),
  project_member_invited: z
    .object({
      project_id: id,
      role: z.enum(['editor', 'commenter', 'viewer', 'professional']),
      pending_account: z.boolean(),
    })
    .strict(),
  /** G-24: credits charged for a finished run (ids and amount only). */
  credits_charged: z
    .object({
      run_id: id,
      capability: z.string().regex(/^[a-z_]{1,40}$/),
      amount: z.number().int().min(0).max(10_000),
    })
    .strict(),
  /** G-24: credits given back for a run. */
  credits_refunded: z.object({ run_id: id, amount: z.number().int().min(0).max(10_000) }).strict(),
  /** G-24: a staff grant or revoke, or a starter grant (the member's id; never the reason). */
  credits_granted: z
    .object({
      user_id: id,
      kind: z.enum(['grant', 'revoke', 'starter']),
      amount: z.number().int().min(-100_000).max(100_000),
    })
    .strict(),
} as const;

export type ServerEventName = keyof typeof SERVER_EVENT_PROPS;
export const SERVER_EVENT_NAMES = Object.keys(SERVER_EVENT_PROPS) as ServerEventName[];
export type ServerEventProps<N extends ServerEventName> = z.infer<(typeof SERVER_EVENT_PROPS)[N]>;

/** The id prop stored in `analytics_events.entity_id` for each server event. */
export const SERVER_EVENT_ENTITY: Record<ServerEventName, string | null> = {
  otp_verified: null,
  signup_completed: null,
  login_completed: null,
  logout: null,
  consent_recorded: null,
  role_selected: null,
  role_switched: null,
  deletion_requested: null,
  deletion_cancelled: null,
  profile_completed: 'professional_id',
  pro_profile_edited: 'professional_id',
  portfolio_created: 'project_id',
  portfolio_image_added: 'project_id',
  portfolio_published: 'project_id',
  portfolio_hidden: 'project_id',
  portfolio_deleted: 'project_id',
  verification_submitted: 'case_id',
  verification_decided: 'case_id',
  professional_verified: 'professional_id',
  search_performed: null,
  search_no_results: null,
  lead_submitted: null,
  enquiry_created: 'conversation_id',
  message_sent: 'conversation_id',
  enquiry_declined: 'conversation_id',
  notification_pref_changed: null,
  notification_sent: 'notification_id',
  block_created: null,
  block_removed: null,
  report_created: 'report_id',
  board_created: 'board_id',
  board_item_added: 'board_id',
  board_shared: 'board_id',
  shared_board_opened: 'board_id',
  board_share_revoked: 'board_id',
  board_item_removed: 'board_id',
  board_item_noted: 'board_id',
  board_canvas_saved: 'board_id',
  board_export_requested: 'board_id',
  board_export_delivered: 'board_id',
  idea_impression: null,
  ideas_search_results: null,
  studio_feed_served: null,
  studio_post_moderated: 'post_id',
  library_asset_transitioned: 'asset_id',
  studio_notification_batched: null,
  studio_search_results: null,
  search_chips_used: null,
  admin_login: null,
  user_suspended: null,
  user_reinstated: null,
  report_decided: 'report_id',
  data_request_resolved: 'request_id',
  project_created: 'project_id',
  estimate_sent: 'project_id',
  estimate_accepted: 'project_id',
  estimate_declined: 'project_id',
  milestone_submitted: 'project_id',
  milestone_confirmed: 'project_id',
  milestone_date_moved: 'project_id',
  issue_raised: 'project_id',
  issue_fixed: 'project_id',
  issue_accepted: 'project_id',
  issue_reopened: 'project_id',
  handover_requested: 'project_id',
  handover_withdrawn: 'project_id',
  project_export_requested: 'project_id',
  project_closed: 'project_id',
  estimate_change_sent: 'project_id',
  project_cancelled: 'project_id',
  plan_sheets_requested: 'plan_id',
  plan_sheets_delivered: 'plan_id',
  plan_share_link_created: 'plan_id',
  plan_share_link_revoked: 'plan_id',
  plan_member_invited: 'plan_id',
  plan_comment_created: 'plan_id',
  plan_sent_to_professional: 'plan_id',
  plan_review_requested: 'plan_id',
  plan_review_submitted: 'plan_id',
  plan_site_visit_recorded: 'plan_id',
  plan_execution_approved: 'plan_id',
  project_asset_added: 'project_id',
  project_member_invited: 'project_id',
  credits_charged: 'run_id',
  credits_refunded: 'run_id',
  // The member is the row's user_id; the entity is never another member (analytics privacy scan).
  credits_granted: null,
};

/**
 * Who each server event is written for (13 §2.3; D-P7-35). `analytics_events.actor_type`; the
 * API's `ServerEventsService` writes user actors today and gains staff and system in phase 2.3.
 */
export const SERVER_EVENT_ACTOR: Record<
  ServerEventName,
  'user' | 'staff' | 'system' | 'guest' | 'viewer' | 'staff_or_system'
> = {
  otp_verified: 'user',
  signup_completed: 'user',
  login_completed: 'user',
  logout: 'user',
  consent_recorded: 'user',
  role_selected: 'user',
  role_switched: 'user',
  deletion_requested: 'user',
  deletion_cancelled: 'user',
  profile_completed: 'user',
  pro_profile_edited: 'user',
  portfolio_created: 'user',
  portfolio_image_added: 'user',
  portfolio_published: 'user',
  portfolio_hidden: 'user',
  portfolio_deleted: 'user',
  verification_submitted: 'user',
  verification_decided: 'staff',
  professional_verified: 'system',
  /** `viewer`: a signed-in member, or a guest with no id (P8 public reads). */
  search_performed: 'viewer',
  search_no_results: 'viewer',
  lead_submitted: 'guest',
  enquiry_created: 'user',
  message_sent: 'user',
  enquiry_declined: 'user',
  notification_pref_changed: 'user',
  notification_sent: 'system',
  block_created: 'user',
  block_removed: 'user',
  report_created: 'user',
  board_created: 'user',
  board_item_added: 'user',
  board_shared: 'user',
  shared_board_opened: 'user',
  board_share_revoked: 'user',
  board_item_removed: 'user',
  board_item_noted: 'user',
  board_canvas_saved: 'user',
  board_export_requested: 'user',
  board_export_delivered: 'user',
  /** `viewer`: guests read Ideas too; a guest row stores no user id. */
  idea_impression: 'viewer',
  ideas_search_results: 'viewer',
  studio_feed_served: 'viewer',
  studio_post_moderated: 'staff_or_system',
  library_asset_transitioned: 'staff_or_system',
  studio_notification_batched: 'system',
  studio_search_results: 'viewer',
  /** `viewer`: a guest row stores no user id (D-TC-66 counts it once). */
  search_chips_used: 'viewer',
  admin_login: 'staff',
  user_suspended: 'staff',
  user_reinstated: 'staff',
  report_decided: 'staff',
  /** `staff_or_system`: resolved by staff from the CLI, or by the worker after grace (13 §2.3.10). */
  data_request_resolved: 'staff_or_system',
  project_created: 'user',
  estimate_sent: 'user',
  estimate_accepted: 'user',
  estimate_declined: 'user',
  milestone_submitted: 'user',
  milestone_confirmed: 'user',
  milestone_date_moved: 'user',
  issue_raised: 'user',
  issue_fixed: 'user',
  issue_accepted: 'user',
  issue_reopened: 'user',
  handover_requested: 'user',
  handover_withdrawn: 'user',
  project_export_requested: 'user',
  project_closed: 'user',
  estimate_change_sent: 'user',
  project_cancelled: 'user',
  plan_sheets_requested: 'user',
  plan_sheets_delivered: 'user',
  plan_share_link_created: 'user',
  plan_share_link_revoked: 'user',
  plan_member_invited: 'user',
  plan_comment_created: 'user',
  plan_sent_to_professional: 'user',
  plan_review_requested: 'user',
  plan_review_submitted: 'user',
  plan_site_visit_recorded: 'user',
  plan_execution_approved: 'user',
  project_asset_added: 'user',
  project_member_invited: 'user',
  credits_charged: 'system',
  credits_refunded: 'system',
  credits_granted: 'staff_or_system',
};

/** Server events kept inside Tatva (`forward_state = never`): staff work is not product analytics. */
export const SERVER_EVENTS_NEVER_FORWARDED: ReadonlySet<ServerEventName> = new Set([
  'verification_decided',
  'lead_submitted',
  'notification_sent',
  'admin_login',
  'user_suspended',
  'user_reinstated',
  'report_decided',
  'data_request_resolved',
  'studio_post_moderated',
  'library_asset_transitioned',
  // TC-4b (D-TC-66): read only by J-37 inside Tatva.
  'search_chips_used',
]);

/**
 * Schema version per event (13 §6.1, ANALYTICS-012; P15 7.8). Raise an event's number whenever
 * its props change shape; the API stores it with every row and the app sends it with every event.
 */
export const EVENT_SCHEMA_VERSION: Readonly<Record<ClientEventName | ServerEventName, number>> = {
  ...(Object.fromEntries(CLIENT_EVENT_NAMES.map((n) => [n, 1])) as Record<ClientEventName, number>),
  ...(Object.fromEntries(SERVER_EVENT_NAMES.map((n) => [n, 1])) as Record<ServerEventName, number>),
  // D-P15-08 tightened these props: a different shape from what earlier builds sent.
  push_permission_prompted: 2,
  ho_onboarding_step_completed: 2,
  error_shown: 2,
  lead_submitted: 2,
  // D-A2-05: optional `origin`.
  enquiry_created: 2,
  // D-TC-71: optional `scope`.
  studio_search_submitted: 2,
  // D-TC-87: `from` gains `detail`.
  studio_category_opened: 2,
  // D-TC-97: the Phase 1 placeholder props were replaced before any build sent the event.
  studio_hidden_item: 2,
  // TC-15 (D-TC-123, D-TC-124): `target_type` and `kind` gain `library_design`.
  report_created: 3,
  // EC-019 (D-EC-1902): `kind` gains `product`.
  board_item_added: 3,
  board_item_removed: 2,
};
