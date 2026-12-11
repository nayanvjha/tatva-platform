import { RoomType } from './portfolio';
import { AiWorkflowsContextSetting } from './ai-workflows';
import { ReportReason } from './safety';
import { z } from './zod';

/**
 * MB-8 AI platform (roadmap A8, TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/09, 21/04 section 6,
 * 21/08 A.6 to A.8 and C.3). One gateway every AI capability goes through. The provider port types
 * live here so the API (gateway) and the worker (J-30) agree on one shape; the adapters live in
 * `@tatva/ai`. Nothing here calls a provider.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

// ---------------------------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------------------------

/** All capability values in the database enum. Never `measurement` (AI spec 14-MVP-DEFINITION/09 section 2). */
export const AiCapability = z.enum([
  'room_analysis',
  'room_redesign',
  'design_brief',
  'moodboard',
  'pro_brief',
  'boq_draft',
  'client_update',
  /** TB-9 (D-TB-68): the design assistant conversation. Its own switch, off by default. */
  'design_assistant',
  /**
   * DS-042 (D-DS-200): the Design Studio capabilities. Off by default in every seed, gated by
   * MVP-D-003 (zero user-facing AI in the MVP), OD-02, OD-03 (provider and region) and OD-08 (spend
   * and real limits). Fake adapter only. Never in `AiCapabilityLive`.
   */
  'plan_brief',
  'plan_edit',
  'plan_explain',
  'plan_render',
  /**
   * ARD 03A (0066, TATVA-DOCS/AI-ROOM-DESIGN-ENGINE): the AI Room Design Engine steps. Each stays off
   * in `ai.capabilities` (seed 053) until the prompt that builds it: reference_analysis (P08),
   * design_spec (P06), room_edit and room_segment (P09), design_turn (P10), room_check (P12). Never in
   * `AiCapabilityLive` yet.
   */
  'reference_analysis',
  'design_spec',
  'room_edit',
  'room_segment',
  'design_turn',
  'room_check',
  /**
   * SI-008 (0070): Spatial Intelligence explanations. A model may only reword the engine's own
   * explanation of a finding as prose; it never sets a number, score, severity or verdict (the hook
   * and `explainSpatialFinding` enforce it). Off in every seed (seed 061). Never in `AiCapabilityLive`.
   */
  'spatial_explain',
  /**
   * G-11 (0074, 10_IMAGE_ENGINE): text-to-image, outpaint, enhance and upscale. Each behind its
   * `ai.capabilities` switch (false in every seed) and its `features.image_*` flag. Without the
   * image key (D-EC-03) staging answers "not set up yet"; the fake adapter runs in local and test only.
   * `image_to_video` is G-18's value, added with them (DATA_MODEL section 3).
   */
  'image_generate',
  'image_outpaint',
  'image_enhance',
  'image_upscale',
  'image_to_video',
  /**
   * AI3-09 (0106): the furniture spec. Tatva AI reads the member's words and proposes values; code
   * keeps a member value only when it can tie it to their input, keeps a proposal only inside a
   * Tatva range rule, and lists the rest as missing. Off in every seed (seed 106). Inline only.
   */
  'furniture_spec',
  /**
   * AHS-P02.7 (0130): the furniture part model. Tatva AI proposes a family and params said by the
   * person for one plan piece; code builds the parts on a copy, the diff and the summary. Off in
   * every seed (seed 120, the fake adapter route). Inline only; never in `AiCapabilityLive`.
   */
  'part_model',
]);
export type AiCapability = z.infer<typeof AiCapability>;

/**
 * AHS-P02.9: the names `ai.paused_capabilities` and `ai.timeouts_ms` accept. Every Tatva AI
 * capability, plus `geom_eval`, the geometry preview job (AHS-P02.4). `geom_eval` is not a
 * capability: it makes no provider call and has no `ai_runs` row of its own, so it stays out of
 * `AiCapability` (and the database enum).
 */
export const AiPauseTarget = z.enum([...AiCapability.options, 'geom_eval']);
export type AiPauseTarget = z.infer<typeof AiPauseTarget>;

/** The four homeowner capabilities OD-02 recommends; the professional three are reserved (A10). */
export const AiCapabilityLive = z.enum([
  'room_analysis',
  'room_redesign',
  'design_brief',
  'moodboard',
]);
export type AiCapabilityLive = z.infer<typeof AiCapabilityLive>;

export const AiRunStatus = z.enum([
  'queued',
  'running',
  'partial',
  'done',
  'failed',
  'cancelled',
  'blocked_policy',
  'unclear_photo',
]);
export type AiRunStatus = z.infer<typeof AiRunStatus>;

/** A run counts as active for the one-active-run rule (21/04 section 6.2, D-MB8-06). */
export const AI_ACTIVE_STATUSES = ['queued', 'running', 'partial'] as const;
/** Terminal: nothing more happens to the run. */
export const AI_TERMINAL_STATUSES = [
  'done',
  'failed',
  'cancelled',
  'blocked_policy',
  'unclear_photo',
] as const;

export const AiFeedback = z.enum([
  'liked',
  'wrong_room',
  'changed_structure',
  'wrong_style',
  'low_quality',
  'other',
]);
export type AiFeedback = z.infer<typeof AiFeedback>;

/** Named progress stages only; never a percentage (prompt 68.5). */
export const AiStage = z.enum([
  'queued',
  'checking_photo',
  'generating',
  'concept',
  'validating',
  'storing',
  /**
   * ARD 06: the workspace generation stages (`WorkspaceRunStage` words): the inline design brief
   * step, the output checks of one concept, and storing it.
   */
  'preparing_brief',
  'checking',
  'saving',
  /** ARD 09: the region edit stages (`EditStage`): mask, provider call, composite. */
  'preparing_mask',
  'calling_provider',
  'compositing',
]);
export type AiStage = z.infer<typeof AiStage>;

/**
 * Run `error_code` values (not HTTP codes): what the history and the AI-11 state panel show.
 * `VALIDATION_REMOVED_CONTENT` is the business-check rejection (21/10 section 12 item 7).
 */
export const AiRunErrorCode = z.enum([
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_RATE_LIMITED',
  'TIMED_OUT',
  'EMPTY_OUTPUT',
  'VALIDATION_REMOVED_CONTENT',
  'POLICY_BLOCKED',
  'UNCLEAR_PHOTO',
  'CANCELLED',
  'INPUT_UNAVAILABLE',
  'NO_ADAPTER',
  'INTERNAL',
  /**
   * ARD 03A (D-ARD-05): J-42 ended a run that stopped moving for `ai.reaper.stale_minutes`; its use
   * is returned. Client copy: "This took too long, so we stopped it. You can try again."
   */
  'STALE_RUN',
  /**
   * ARD 03B (debt 6): the provider could not take the request (a 400 that is not about the image, an
   * unknown model, a 422, or a field the adapter cannot honour). Not retried, not failed over.
   */
  'PROVIDER_BAD_REQUEST',
  /** ARD 03B (debt 6): the provider said the photo itself is unusable (corrupt, too small, content). */
  'INPUT_REJECTED',
  /**
   * ARD 06 (R-08): an image came back but failed the output checks (too small, wrong shape, blank,
   * or the same as the photo). That concept is discarded; 08, 09 and 12 reuse the code.
   */
  'CHECK_FAILED',
]);
export type AiRunErrorCode = z.infer<typeof AiRunErrorCode>;

/** ARD 03A: the member-facing words for `STALE_RUN`, the same on web and phone. */
export const STALE_RUN_TEXT = 'This took too long, so we stopped it. You can try again.';

/**
 * ARD 03B: the member-facing words for `PROVIDER_BAD_REQUEST`. Uses are not returned for this code
 * until 03C, so the copy does not promise that nothing was used up.
 */
export const PROVIDER_BAD_REQUEST_TEXT =
  'Something in this request did not work. Please try again.';

/** ARD 03B: the member-facing words for `INPUT_REJECTED`, the same on web and phone. */
export const INPUT_REJECTED_TEXT = 'The image service could not use this photo. Try another photo.';

/** ARD 06: the member-facing words for `CHECK_FAILED`, the same on web and phone. */
export const CHECK_FAILED_TEXT = 'The result did not pass our checks.';

// ---------------------------------------------------------------------------------------------
// Member API (Batch A24)
// ---------------------------------------------------------------------------------------------

export const AiProgress = z
  .object({
    stage: AiStage,
    concept: z.number().int().min(1).optional(),
    of: z.number().int().min(1).optional(),
    /** ARD 03A (D-ARD-05): J-30 picked the run up again after its worker stalled; counted once. */
    restarted: z.boolean().optional(),
    /**
     * ARD 03C (D-ARD-12): the run ended `failed`, `blocked_policy`, `unclear_photo` or `cancelled`
     * with nothing stored, and its use was given back (or was never counted).
     */
    use_returned: z.boolean().optional(),
  })
  .strict();
export type AiProgress = z.infer<typeof AiProgress>;

export const AiRunOutput = z
  .object({
    id,
    variant_index: z.number().int().min(0),
    file_id: id.nullable(),
    kept: z.boolean(),
    feedback: AiFeedback.nullable(),
    feedback_text: z.string().max(300).nullable(),
  })
  .strict();
export type AiRunOutput = z.infer<typeof AiRunOutput>;

export const AiProvenance = z
  .object({
    provider: z.string().nullable(),
    model_id: z.string().nullable(),
    region: z.string().nullable(),
    prompt_version: z.string(),
    data_left_india: z.boolean(),
  })
  .strict();
export type AiProvenance = z.infer<typeof AiProvenance>;

export const AiRunSummary = z
  .object({
    id,
    capability: AiCapability,
    status: AiRunStatus,
    created_at: isoInstant,
    kept_count: z.number().int().min(0),
    cover_output_id: id.nullable(),
  })
  .strict();
export type AiRunSummary = z.infer<typeof AiRunSummary>;

export const AiRun = z
  .object({
    id,
    capability: AiCapability,
    status: AiRunStatus,
    created_at: isoInstant,
    kept_count: z.number().int().min(0),
    cover_output_id: id.nullable(),
    progress: AiProgress,
    output: z.record(z.string(), z.unknown()).nullable(),
    outputs: z.array(AiRunOutput),
    provenance: AiProvenance,
    error_code: AiRunErrorCode.nullable(),
    finished_at: isoInstant.nullable(),
  })
  .strict();
export type AiRun = z.infer<typeof AiRun>;

export const AiRunList = z
  .object({ data: z.array(AiRunSummary), next_cursor: z.string().nullable() })
  .strict();
export type AiRunList = z.infer<typeof AiRunList>;

export const AiRunsQuery = z
  .object({
    capability: AiCapability.optional(),
    kept: z.enum(['0', '1']).optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type AiRunsQuery = z.infer<typeof AiRunsQuery>;

export const AiCapabilityStatus = z
  .object({
    enabled: z.boolean(),
    /** Only while `ai.limits` exists (OD-08); omitted, never invented, while limits are undecided. */
    remaining: z.number().int().min(0).optional(),
    reset_at: isoInstant.optional(),
    warn_at: z.number().int().min(0).optional(),
  })
  .strict();
export type AiCapabilityStatus = z.infer<typeof AiCapabilityStatus>;

/** GET /ai/status (21/08 C.3). */
export const AiStatus = z
  .object({
    enabled: z.boolean(),
    paused: z.boolean(),
    consent: z
      .object({
        required: z.boolean(),
        given_at: isoInstant.nullable(),
        notice_id: id.nullable(),
        notice_version: z.string().nullable(),
      })
      .strict(),
    active_run_id: id.nullable(),
    capabilities: z.partialRecord(AiCapabilityLive, AiCapabilityStatus),
    data_processing_regions: z.array(z.string()),
  })
  .strict();
export type AiStatus = z.infer<typeof AiStatus>;

export const UpdateAiRunOutput = z
  .object({
    kept: z.boolean().optional(),
    feedback: AiFeedback.nullable().optional(),
    feedback_text: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'empty_patch');
export type UpdateAiRunOutput = z.infer<typeof UpdateAiRunOutput>;

export const ReportAiOutput = z
  .object({
    output_id: id,
    /** The P10 report reasons (MVP-D-073); one list for every report target (D-MB8-09). */
    reason: ReportReason,
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type ReportAiOutput = z.infer<typeof ReportAiOutput>;

export const SaveAiOutputToBoard = z
  .object({
    output_id: id,
    board_id: id.optional(),
    new_board_name: z.string().trim().min(1).max(60).optional(),
  })
  .strict();
export type SaveAiOutputToBoard = z.infer<typeof SaveAiOutputToBoard>;

export const ShareAiOutput = z.object({ conversation_id: id, output_id: id.optional() }).strict();
export type ShareAiOutput = z.infer<typeof ShareAiOutput>;

// ---------------------------------------------------------------------------------------------
// Admin (21/08 C.5)
// ---------------------------------------------------------------------------------------------

export const AdminAiRunsQuery = z
  .object({
    capability: AiCapability.optional(),
    status: AiRunStatus.optional(),
    /** G-25 gap: run monitoring filters (provider name, a date range in India time, data left India). */
    provider: z
      .string()
      .regex(/^[a-z0-9_-]{1,40}$/)
      .optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    left_india: z.enum(['yes', 'no']).optional(),
    include: z.literal('output').optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();
export type AdminAiRunsQuery = z.infer<typeof AdminAiRunsQuery>;

export const AdminAiRunRow = z
  .object({
    id,
    capability: AiCapability,
    status: AiRunStatus,
    provider: z.string().nullable(),
    model_id: z.string().nullable(),
    region: z.string().nullable(),
    prompt_version: z.string(),
    data_left_india: z.boolean(),
    attempt: z.number().int(),
    tokens_in: z.number().int(),
    tokens_out: z.number().int(),
    images_out: z.number().int(),
    cost_paise: z.number().int(),
    latency_ms: z.number().int().nullable(),
    error_code: z.string().nullable(),
    created_at: isoInstant,
    finished_at: isoInstant.nullable(),
    /** Only with `?include=output` and an `X-Access-Reason`; audited. */
    output: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict();
export type AdminAiRunRow = z.infer<typeof AdminAiRunRow>;

export const AdminAiRunList = z
  .object({ data: z.array(AdminAiRunRow), next_cursor: z.string().nullable() })
  .strict();
export type AdminAiRunList = z.infer<typeof AdminAiRunList>;

/**
 * ARD 13 (D-ARD-20): a model id a staff route change may name. Letters, digits, dot, dash,
 * underscore, colon, slash and at; 1 to 120 characters (the `AiRoute.model_id` bound).
 */
export const AI_MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/;
/** ARD 13: a provider name in `ai.providers` and `ai.routes` (registry names are lower case). */
export const AI_PROVIDER_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

/** ARD 13: one route a staff member sets for a capability (merged into `ai.routes`). */
export const AdminAiRouteChange = z
  .object({
    primary: z.string().regex(AI_PROVIDER_NAME_PATTERN),
    model_id: z.string().regex(AI_MODEL_ID_PATTERN),
    region: z
      .string()
      .min(1)
      .max(40)
      .regex(/^[a-z0-9-]+$/),
    /** `null` removes the fallback. */
    fallback: z.string().regex(AI_PROVIDER_NAME_PATTERN).nullable().optional(),
    fallback_model_id: z.string().regex(AI_MODEL_ID_PATTERN).nullable().optional(),
  })
  .strict();
export type AdminAiRouteChange = z.infer<typeof AdminAiRouteChange>;

export const AdminAiSettings = z
  .object({
    kill_switch: z.boolean().optional(),
    /** DS-042 (D-DS-206): room for every capability, so staff can pause all of them. */
    paused_capabilities: z.array(AiPauseTarget).max(AiPauseTarget.options.length).optional(),
    envelope_paise_month: z.number().int().min(0).nullable().optional(),
    /**
     * ARD 13 (D-ARD-20): per-capability route changes, merged into `ai.routes` (capabilities not
     * named keep their route). The primary must be a registered adapter or carry
     * `allow_not_set_up: true` (a provider whose key is not on this service yet).
     */
    routes: z.partialRecord(AiCapability, AdminAiRouteChange).optional(),
    /** ARD 13: names the route change may point at although no adapter is registered (no key yet). */
    allow_not_set_up: z.array(z.string().regex(AI_PROVIDER_NAME_PATTERN)).max(10).optional(),
    /** ARD 13: provider switches merged into `ai.providers` (never keys). */
    providers: z
      .record(
        z.string().regex(AI_PROVIDER_NAME_PATTERN),
        z.object({ enabled: z.boolean() }).strict(),
      )
      .optional(),
    /** ARD 13: capability switches merged into `ai.capabilities`. */
    capabilities: z.partialRecord(AiCapability, z.boolean()).optional(),
    /** ARD 13: make one stored prompt version the active one of its capability. */
    prompt_activation: z
      .object({ capability: AiCapability, version: z.string().min(1).max(40) })
      .strict()
      .optional(),
    /** AI3-05: replaces `ai.workflows.context` (rules and knowledge in the listed capabilities). */
    workflow_context: AiWorkflowsContextSetting.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'empty_patch');
export type AdminAiSettings = z.infer<typeof AdminAiSettings>;

/** ARD 13: one adapter as the registry of this API process sees it (never a key value). */
export const AdminAiAdapterState = z.object({ name: z.string(), set_up: z.boolean() }).strict();
export type AdminAiAdapterState = z.infer<typeof AdminAiAdapterState>;

/** ARD 13: `GET /admin/ai/settings` (ops and super admin read). */
export const AdminAiSettingsView = z
  .object({
    kill_switch: z.boolean(),
    paused_capabilities: z.array(AiPauseTarget),
    envelope_paise_month: z.number().int().nullable(),
    month_spend_paise: z.number().int().min(0),
    // Declared further down (provider port section); read lazily.
    routes: z.lazy(() => AiRoutesSetting),
    providers: z.lazy(() => AiProvidersSetting),
    capabilities: z.partialRecord(AiCapability, z.boolean()),
    /** Active prompt version per capability (absent when none is active). */
    active_prompts: z.partialRecord(AiCapability, z.string()),
    /** AI3-05: `ai.workflows.context` (absent before seed 095). */
    workflow_context: AiWorkflowsContextSetting.optional(),
    /** The adapters this API could build from its own variables (the worker reads the same names). */
    adapters: z.array(AdminAiAdapterState),
    /** How soon a change reaches running services (the API cache and the worker's per-job read). */
    pickup: z
      .object({ api_cache_ms: z.number().int().min(0), worker: z.literal('every_job') })
      .strict(),
  })
  .strict();
export type AdminAiSettingsView = z.infer<typeof AdminAiSettingsView>;

/** ARD 13: `GET /admin/ai/prompts?capability=`. Prompt text is created only in reviewed seeds. */
export const AdminAiPromptsQuery = z.object({ capability: AiCapability.optional() }).strict();
export type AdminAiPromptsQuery = z.infer<typeof AdminAiPromptsQuery>;

export const AdminAiPromptRow = z
  .object({
    id,
    capability: AiCapability,
    version: z.string(),
    owner: z.string(),
    active: z.boolean(),
    system: z.string(),
    template: z.string(),
    created_at: isoInstant,
  })
  .strict();
export type AdminAiPromptRow = z.infer<typeof AdminAiPromptRow>;

export const AdminAiPromptList = z.object({ data: z.array(AdminAiPromptRow) }).strict();
export type AdminAiPromptList = z.infer<typeof AdminAiPromptList>;

/** ARD 13: one `ai_run_events` row on the staff run detail page. */
export const AdminAiRunEvent = z
  .object({
    id,
    step: z.string(),
    started_at: isoInstant,
    finished_at: isoInstant.nullable(),
    outcome: z.string().nullable(),
    provider: z.string().nullable(),
    latency_ms: z.number().int().nullable(),
    /** The API request id that queued the job (D-ARD-20: kept in `detail.request_id`). */
    request_id: z.string().nullable(),
    /** The event detail with `request_id` removed; never member text, keys or signed links. */
    detail: z.record(z.string(), z.unknown()),
  })
  .strict();
export type AdminAiRunEvent = z.infer<typeof AdminAiRunEvent>;

export const AdminAiRunDetailOutput = z
  .object({
    id,
    variant_index: z.number().int(),
    file_id: id.nullable(),
    kept: z.boolean(),
    moderation_status: z.string().nullable(),
    checks: z.record(z.string(), z.unknown()).nullable(),
    created_at: isoInstant,
  })
  .strict();
export type AdminAiRunDetailOutput = z.infer<typeof AdminAiRunDetailOutput>;

/** ARD 13: `GET /admin/ai/runs/:id` (ops and super admin). */
export const AdminAiRunDetail = z
  .object({
    run: AdminAiRunRow.extend({
      parent_run_id: id.nullable(),
      started_at: isoInstant.nullable(),
      nonce_set: z.boolean(),
      reserved_paise: z.number().int(),
      /** W0.05: the model that answered when a fallback route answered (callCapability); else null. */
      answered_model: z.string().nullable(),
    }),
    /** The request id of the first event that carries one (the request that queued the run). */
    request_id: z.string().nullable(),
    /**
     * Run params: only with `?include=params` and an `X-Access-Reason` (audited `ai.read_params`);
     * otherwise the list of param keys only.
     */
    params: z.record(z.string(), z.unknown()).nullable(),
    param_keys: z.array(z.string()),
    events: z.array(AdminAiRunEvent),
    outputs: z.array(AdminAiRunDetailOutput),
    links: z
      .object({
        project_id: id.nullable(),
        edit_ids: z.array(id),
        turn_ids: z.array(id),
        version_ids: z.array(id),
      })
      .strict(),
  })
  .strict();
export type AdminAiRunDetail = z.infer<typeof AdminAiRunDetail>;

export const AdminAiRunDetailQuery = z.object({ include: z.literal('params').optional() }).strict();
export type AdminAiRunDetailQuery = z.infer<typeof AdminAiRunDetailQuery>;

/**
 * ARD 13 (D-ARD-20): the one definition of an accepted image. An image output counts as accepted
 * when it was kept, made the project's current version, used as the base of an edit, or exported.
 * Cost per accepted image is the sum of `cost_paise` of image runs (`room_redesign`, `room_edit`)
 * in the window divided by the accepted outputs of those runs.
 */
export const ACCEPTED_IMAGE_DEFINITION =
  'An image output is accepted when it was kept, made the current version, used as an edit base, or exported.';

export const AdminAiMetricsQuery = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    capability: AiCapability.optional(),
    provider: z.string().regex(AI_PROVIDER_NAME_PATTERN).optional(),
  })
  .strict();
export type AdminAiMetricsQuery = z.infer<typeof AdminAiMetricsQuery>;

export const AdminAiMetrics = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    computed_at: isoInstant,
    totals: z
      .object({
        runs: z.number().int(),
        failed: z.number().int(),
        failure_rate: z.number().nullable(),
        retried: z.number().int(),
        retry_rate: z.number().nullable(),
      })
      .strict(),
    latency: z.array(
      z
        .object({
          capability: AiCapability,
          provider: z.string().nullable(),
          runs: z.number().int(),
          p50_ms: z.number().nullable(),
          p95_ms: z.number().nullable(),
        })
        .strict(),
    ),
    failures: z.array(
      z.object({ error_code: z.string(), runs: z.number().int(), share: z.number() }).strict(),
    ),
    runs_per_day: z.array(z.object({ day: z.iso.date(), runs: z.number().int() }).strict()),
    images: z
      .object({
        image_cost_paise: z.number().int(),
        outputs: z.number().int(),
        accepted: z.number().int(),
        cost_per_accepted_paise: z.number().nullable(),
        definition: z.string(),
      })
      .strict(),
    envelope: z
      .object({
        month_spend_paise: z.number().int(),
        envelope_paise_month: z.number().int().nullable(),
      })
      .strict(),
  })
  .strict();
export type AdminAiMetrics = z.infer<typeof AdminAiMetrics>;

// ---------------------------------------------------------------------------------------------
// Provider port (21/04 section 6.3). Serialisable parts are zod; the adapter interface is TS.
// ---------------------------------------------------------------------------------------------

/** A reference to a stored Tatva file; adapters receive a short-lived signed URL, never a key. */
export const AiFileRef = z
  .object({
    file_id: id,
    url: z.string().min(1).max(4000),
    mime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type AiFileRef = z.infer<typeof AiFileRef>;

export const StructuredRequest = z
  .object({
    capability: AiCapability,
    model_id: z.string().min(1).max(120),
    prompt_version: z.string().min(1).max(60),
    system: z.string().max(20000),
    user_text: z.string().max(8000),
    images: z.array(AiFileRef).max(4),
    /** JSON schema the output must match (from `ai_prompts.schema`). */
    schema: z.record(z.string(), z.unknown()),
    max_output_tokens: z.number().int().min(1).max(8192),
    /** Test mode only (the fake adapter): injected failure and latency. Ignored by real adapters. */
    test: z
      .object({
        fail: z
          .enum([
            '429',
            '5xx',
            'timeout',
            'policy',
            'malformed',
            'oversize',
            // ARD 03B: the two new error kinds.
            'bad_request',
            'input_rejected',
          ])
          .optional(),
        fail_times: z.number().int().min(1).max(10).optional(),
        latency_ms: z.number().int().min(0).max(10000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type StructuredRequest = z.infer<typeof StructuredRequest>;

export const AiUsage = z
  .object({
    tokens_in: z.number().int().min(0),
    tokens_out: z.number().int().min(0),
    images_out: z.number().int().min(0),
  })
  .strict();
export type AiUsage = z.infer<typeof AiUsage>;

export const StructuredResult = z
  .object({
    output: z.unknown(),
    usage: AiUsage,
    provider: z.string(),
    model_id: z.string(),
    region: z.string(),
    latency_ms: z.number().int().min(0),
  })
  .strict();
export type StructuredResult = z.infer<typeof StructuredResult>;

/**
 * ARD 03B (D-ARD-08): what each image in an edit request is for. `room` is the member's photo,
 * `base` the version being edited; exactly one of them is sent, first. References carry their role
 * so the adapter can tell the provider what to take from each. `guide` images (for example a line
 * overlay) are never sent to a provider that cannot use them.
 */
export const ImageRole = z.enum([
  'room',
  'base',
  'reference_style',
  'reference_colour',
  'reference_material',
  'reference_furniture',
  'reference_lighting',
  'reference_layout',
  'product',
  'guide',
]);
export type ImageRole = z.infer<typeof ImageRole>;

/** One image in an edit request: a stored file plus its role (`AiFileRef` itself is unchanged). */
export const AiImageInput = AiFileRef.extend({ role: ImageRole }).strict();
export type AiImageInput = z.infer<typeof AiImageInput>;

export const ImageAspect = z.enum(['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16']);
export type ImageAspect = z.infer<typeof ImageAspect>;

/** ARD 03B: the output the caller asks for; an adapter degrades what it cannot do, with a note. */
export const ImageOutput = z
  .object({
    aspect: ImageAspect.optional(),
    long_edge: z.number().int().min(512).max(4096).optional(),
    format: z.enum(['png', 'jpeg', 'webp']).optional(),
  })
  .strict();
export type ImageOutput = z.infer<typeof ImageOutput>;

/** ARD 03B: the closed list of provider options; no free-form pass-through. */
export const ImageOptions = z
  .object({
    quality: z.enum(['low', 'medium', 'high', 'auto']).optional(),
    input_fidelity: z.enum(['low', 'high']).optional(),
    moderation: z.enum(['auto', 'low']).optional(),
  })
  .strict();
export type ImageOptions = z.infer<typeof ImageOptions>;

const BASE_ROLES = new Set<ImageRole>(['room', 'base']);

/**
 * The image edit request (port v2, ARD 03B, D-ARD-08).
 *
 * Mask convention at the port (what adapters receive, R-07): an RGBA PNG with the same width and
 * height as the first image, where alpha 0 marks the region to change and alpha 255 is kept. This
 * is not the stored mask: the canonical `ai_mask` file (P09) is single-channel, white 255 = edit,
 * black 0 = keep, and the worker converts it with sharp before the call (`packages/ai` has no
 * image library, so adapters never convert).
 */
export const ImageEditRequest = z
  .object({
    capability: AiCapability,
    model_id: z.string().min(1).max(120),
    prompt_version: z.string().min(1).max(60),
    instruction: z.string().max(4000),
    images: z.array(AiImageInput).min(1).max(8),
    concepts: z.number().int().min(1).max(4),
    mask: AiFileRef.optional(),
    /**
     * G-11: what the picture should not show. Folded into the instruction by the worker
     * (`negative_folded`) unless the adapter documents a field for it; PII is stripped first.
     */
    negative: z.string().max(1000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
    output: ImageOutput.optional(),
    options: ImageOptions.optional(),
    test: StructuredRequest.shape.test,
  })
  .strict()
  .superRefine((req, ctx) => {
    const first = req.images[0];
    if (first && !BASE_ROLES.has(first.role)) {
      ctx.addIssue({
        code: 'custom',
        path: ['images', 0, 'role'],
        message: 'first_image_room_or_base',
      });
    }
    if (req.images.filter((i) => BASE_ROLES.has(i.role)).length !== 1) {
      ctx.addIssue({ code: 'custom', path: ['images'], message: 'exactly_one_room_or_base' });
    }
    if (req.mask) {
      if (req.mask.mime !== 'image/png') {
        ctx.addIssue({ code: 'custom', path: ['mask', 'mime'], message: 'mask_png_only' });
      }
      if (first && (req.mask.width !== first.width || req.mask.height !== first.height)) {
        ctx.addIssue({ code: 'custom', path: ['mask'], message: 'mask_size_mismatch' });
      }
    }
  });
export type ImageEditRequest = z.infer<typeof ImageEditRequest>;

/**
 * G-11 (10_IMAGE_ENGINE section 3.1): text to image. No input image; optional style references.
 * `negative` is folded into the instruction unless a documented field exists.
 */
export const ImageGenerateRequest = z
  .object({
    capability: AiCapability,
    model_id: z.string().min(1).max(120),
    prompt_version: z.string().min(1).max(60),
    instruction: z.string().min(1).max(4000),
    negative: z.string().max(1000).optional(),
    /** AI3-07: up to 10 here; each adapter refuses more than its own `features.max_refs`. */
    references: z.array(AiImageInput).max(10).optional(),
    concepts: z.number().int().min(1).max(4),
    seed: z.number().int().min(0).max(2147483647).optional(),
    output: ImageOutput.optional(),
    test: StructuredRequest.shape.test,
  })
  .strict();
export type ImageGenerateRequest = z.infer<typeof ImageGenerateRequest>;

/**
 * G-11 (10_IMAGE_ENGINE section 3.1): a provider upscale. Until an upscale adapter is chosen by a
 * written bake-off, only the deterministic tier runs ("Enlarged, no detail added"); `factor` above
 * what an adapter supports is clamped with the note `factor_clamped:<n>`.
 */
export const UpscaleRequest = z
  .object({
    capability: AiCapability,
    model_id: z.string().min(1).max(120),
    image: AiFileRef,
    factor: z.number().int().min(2).max(4),
    test: StructuredRequest.shape.test,
  })
  .strict();
export type UpscaleRequest = z.infer<typeof UpscaleRequest>;

/** Adapter output for one concept: bytes in memory, handed to the media pipeline, never stored by the adapter. */
export interface ImageConcept {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

export interface ImageResult {
  concepts: ImageConcept[];
  usage: AiUsage;
  provider: string;
  model_id: string;
  region: string;
  latency_ms: number;
  /**
   * ARD 03B: machine codes for anything the adapter or the worker changed or noticed (for example
   * `guide_dropped`, `aspect_degraded:16:9:3:2`). Never provider text.
   */
  notes: string[];
  /** The seed the provider used, or null where seeds are not supported. */
  seed_used: number | null;
}

/**
 * ARD 03B (D-ARD-08): what an adapter can do, published on every adapter. The worker's
 * `fitImageRequest` reads it before every call and refuses or degrades with a note, never silently.
 * `trains_on_inputs: true` means the provider's terms allow training on what it is sent; such an
 * adapter never receives a member photo.
 */
export const ProviderFeatures = z
  .object({
    /** G-11: `generateImage` (text to image) and `upscale` join only where the vendor documents them. */
    ops: z.array(
      z.enum(['analyseImage', 'generateText', 'editImage', 'segment', 'generateImage', 'upscale']),
    ),
    mask: z.enum(['exact', 'guidance', 'none']),
    seed: z.boolean(),
    max_refs: z.number().int().min(0),
    aspects: z.array(z.string()),
    max_long_edge: z.number().int().min(0),
    n_per_call: z.number().int().min(1),
    trains_on_inputs: z.boolean(),
    terms_source: z.string().min(1).max(300),
    terms_read: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /**
     * ARD 03B: the `ImageEditRequest.options` fields this adapter uses; the worker drops the rest
     * with `option_ignored:<name>` (decision register note, 23 Nov 2026). Absent means none.
     */
    options: z.array(z.enum(['quality', 'input_fidelity', 'moderation'])).optional(),
  })
  .strict();
export type ProviderFeatures = z.infer<typeof ProviderFeatures>;

const unit = z.number().min(0).max(1);

/** ARD 03B: a segmentation request (tap-to-select, P09). Points and boxes are normalised 0 to 1. */
export const SegmentRequest = z
  .object({
    capability: AiCapability,
    model_id: z.string().min(1).max(120),
    image: AiFileRef,
    labels: z.array(z.string().min(1).max(40)).max(8).default([]),
    points: z
      .array(z.object({ x: unit, y: unit, positive: z.boolean() }).strict())
      .max(16)
      .default([]),
    boxes: z
      .array(z.object({ x0: unit, y0: unit, x1: unit, y1: unit }).strict())
      .max(8)
      .default([]),
    max_masks: z.number().int().min(1).max(32).default(8),
    test: StructuredRequest.shape.test,
  })
  .strict()
  .refine((r) => r.labels.length + r.points.length + r.boxes.length > 0, {
    message: 'labels_points_or_boxes_required',
  });
export type SegmentRequest = z.infer<typeof SegmentRequest>;

/** One mask from a segmentation call: PNG bytes as the provider returned them (converted by the worker). */
export interface SegmentMask {
  label: string | null;
  score: number;
  bytes: Uint8Array;
  width: number;
  height: number;
  /** Normalised 0 to 1, or null when the provider gave none. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;
}

export interface SegmentResult {
  masks: SegmentMask[];
  usage: AiUsage;
  provider: string;
  model_id: string;
  region: string;
  latency_ms: number;
  notes: string[];
}

export const CostEstimate = z
  .object({
    paise: z.number().int().min(0),
    /** The price line used, quoted from the provider page with its read date (21/11). */
    basis: z.string().max(300),
  })
  .strict();
export type CostEstimate = z.infer<typeof CostEstimate>;

export type AiOperation =
  'analyseImage' | 'generateText' | 'editImage' | 'segment' | 'generateImage' | 'upscale';

/**
 * Adapter failure. `kind` drives the J-30 retry and failover rules: only `rate_limited` and
 * `unavailable` are retried and may fail over; `policy` never retries (21/04 section 6.2).
 */
export type AiProviderErrorKind =
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'policy'
  | 'malformed'
  | 'oversize'
  | 'refused'
  /** ARD 03B: the provider could not take the request (not retried, not failed over). */
  | 'bad_request'
  /** ARD 03B: the provider rejected the image itself (not retried, not failed over). */
  | 'input_rejected';

export class AiProviderError extends Error {
  override name = 'AiProviderError';
  constructor(
    readonly kind: AiProviderErrorKind,
    message: string = kind,
  ) {
    super(message);
  }
}

/** Safety rules every adapter's HTTP layer applies (21/04 section 6.3, 21/10 section 6). */
export interface ProviderSafety {
  baseUrls: readonly string[];
  followRedirects: false;
  maxResponseBytes: number;
  timeoutMs: number;
  /** Plain HTTP is allowed only on loopback (tests). */
  allowLoopbackHttp: boolean;
  redaction: 'ids_tokens_cost_latency_only';
}

/**
 * The one port. Adapters translate requests and responses only; consent, PII strip, validation,
 * cost and provenance are the gateway's (21/04 section 6.3). No tool or function-calling surface.
 */
export interface AiProvider {
  readonly name: string;
  readonly safety: ProviderSafety;
  /** ARD 03B (D-ARD-08): what this adapter can do; read before every call. */
  readonly features: ProviderFeatures;
  analyseImage(req: StructuredRequest): Promise<StructuredResult>;
  generateText(req: StructuredRequest): Promise<StructuredResult>;
  editImage(req: ImageEditRequest): Promise<ImageResult>;
  /** ARD 03B: segmentation (masks from labels, points or boxes); only adapters with `segment` in `features.ops`. */
  segment?(req: SegmentRequest): Promise<SegmentResult>;
  /** G-11: text to image; only adapters with `generateImage` in `features.ops` (vendor documented). */
  generateImage?(req: ImageGenerateRequest): Promise<ImageResult>;
  /** G-11: provider upscale; no adapter has it yet (a written bake-off chooses one). */
  upscale?(req: UpscaleRequest): Promise<ImageResult>;
  estimate(
    op: AiOperation,
    req:
      StructuredRequest | ImageEditRequest | SegmentRequest | ImageGenerateRequest | UpscaleRequest,
  ): CostEstimate;
  health(): Promise<{ ok: boolean; latency_ms: number }>;
}

// ---------------------------------------------------------------------------------------------
// Settings (21/08 A.8). Keys under `ai.*` plus `features.ai`.
// ---------------------------------------------------------------------------------------------

export const AiRoute = z
  .object({
    primary: z.string().min(1).max(40),
    fallback: z.string().min(1).max(40).optional(),
    model_id: z.string().min(1).max(120),
    region: z.string().min(1).max(40),
    /**
     * ARD 03B (canonical amendment 6, R-08): the model the fallback adapter uses. Without it the
     * fallback is called with `model_id` (routes written before 03B keep working).
     */
    fallback_model_id: z.string().min(1).max(120).optional(),
  })
  .strict();
export type AiRoute = z.infer<typeof AiRoute>;
export const AiRoutesSetting = z.partialRecord(AiCapability, AiRoute);
export type AiRoutesSetting = z.infer<typeof AiRoutesSetting>;

export const AiLimitsSetting = z.partialRecord(
  AiCapability,
  z
    .object({
      count: z.number().int().min(0),
      period_days: z.number().int().min(1).max(366),
      warn_at: z.number().int().min(0).default(2),
      /**
       * AHS-P02.8 (`ai.limits.part_model.repairs`): automatic repairs per person turn. Read for
       * `part_model` only; absent means 2, and code never allows more than 2. 0 turns the repair
       * loop off on its own.
       */
      repairs: z.number().int().min(0).max(2).optional(),
    })
    .strict(),
);
export type AiLimitsSetting = z.infer<typeof AiLimitsSetting>;

export const AiEnvelopeSetting = z.number().int().min(0);
export const AiKillSwitchSetting = z.boolean();
export const AiPausedCapabilitiesSetting = z.array(AiPauseTarget);
export const AiProvidersSetting = z.record(z.string(), z.object({ enabled: z.boolean() }).strict());
export type AiProvidersSetting = z.infer<typeof AiProvidersSetting>;

export const AiRetentionSetting = z
  .object({
    input_days: z.number().int().min(1).max(365),
    unkept_output_days: z.number().int().min(1).max(365),
  })
  .strict();
export type AiRetentionSetting = z.infer<typeof AiRetentionSetting>;

export const AiRunHistorySetting = z.number().int().min(30).max(3650);

/** AHS-P02.9: `geom_eval` is the whole geometry preview job (10,000 ms when absent, an estimate). */
export const AiTimeoutsSetting = z.partialRecord(
  AiPauseTarget,
  z.number().int().min(1000).max(900000),
);
export type AiTimeoutsSetting = z.infer<typeof AiTimeoutsSetting>;

export const AiConcurrencySetting = z.partialRecord(AiCapability, z.number().int().min(1).max(32));
export type AiConcurrencySetting = z.infer<typeof AiConcurrencySetting>;

/**
 * ARD 03A (D-ARD-06): active runs a member may hold at once across capabilities; the database keeps
 * one per capability (`ai_runs_one_active_per_cap_uq`). Seed 053: 3.
 */
export const AiMaxActiveRunsSetting = z.number().int().min(1).max(10);

/** ARD 03A (D-ARD-05): J-42 ends queued, running or partial runs older than this (`ai.reaper`). */
export const AiReaperSetting = z
  .object({
    stale_minutes: z.number().int().min(5).max(120),
    /** G-11 (TD-17): a window per capability (its timeout plus a margin); absent ones use `stale_minutes`. */
    per_capability: z.partialRecord(AiCapability, z.number().int().min(2).max(120)).optional(),
  })
  .strict();

/**
 * G-11 (`ai.edit`): the composite step. `feather_px` softens the mask edge before blending (inside
 * the mask only); `aspect_tolerance` is how far a provider's output aspect may differ from the base
 * before the concept fails (both estimates set at build, not measured).
 */
export const AiEditSetting = z
  .object({
    feather_px: z.number().int().min(0).max(64),
    aspect_tolerance: z.number().min(0).max(0.2),
  })
  .strict();
export type AiEditSetting = z.infer<typeof AiEditSetting>;
export type AiReaperSetting = z.infer<typeof AiReaperSetting>;

/**
 * ARD 03A: AI Redesign workspace limits (`ai.workspace`). Later prompts add their own optional
 * keys (`output_checks`, `reference_copy_hamming`, `chat_context_turns`).
 */
/**
 * ARD 06: the inline output checks of one generated concept (`ai.workspace.output_checks`).
 * Starting values in seed 063 are estimates, not measured.
 */
export const AiOutputChecksSetting = z
  .object({
    min_short_edge: z.number().int().min(64).max(4096),
    aspect_tolerance: z.number().min(0).max(1),
    blank_stddev_min: z.number().min(0).max(128),
    min_change_hamming: z.number().int().min(0).max(64),
  })
  .strict();
export type AiOutputChecksSetting = z.infer<typeof AiOutputChecksSetting>;

export const AiWorkspaceSettings = z
  .object({
    max_concepts: z.number().int().min(1).max(4),
    max_references: z.number().int().min(0).max(6),
    prompt_max_chars: z.number().int().min(100).max(4000),
    edit_feather_px: z.number().int().min(0).max(64),
    /** ARD 06: the inline output checks (seed 063). */
    output_checks: AiOutputChecksSetting.optional(),
    /**
     * ARD 08: a concept whose perceptual hash is closer than this many bits to a reference picture
     * is discarded as a copy (seed 065: 12, an estimate).
     */
    reference_copy_hamming: z.number().int().min(0).max(64).optional(),
    /** ARD 10: earlier chat turns sent back to the planning model (seed 067: 8). */
    chat_context_turns: z.number().int().min(0).max(30).optional(),
    /**
     * AIA-4: the long edge a workspace redesign asks the image service for (Gemini `imageSize`:
     * up to 1024 is 1K, up to 2048 is 2K). Capped by the adapter's `max_long_edge`. Absent: 1024,
     * the size before AIA-4 (results 896x1200 for a 3:4 photo).
     */
    output_long_edge: z.number().int().min(512).max(4096).optional(),
  })
  .strict();
export type AiWorkspaceSettings = z.infer<typeof AiWorkspaceSettings>;

/** ARD 03A: J-43 output quality checks (`ai.checks`), informational, off until P12 (R-11). */
export const AiChecksSetting = z.object({ enabled: z.boolean() }).strict();
export type AiChecksSetting = z.infer<typeof AiChecksSetting>;

export const AiIntakeSetting = z
  .object({
    max_bytes: z.number().int().min(1024),
    min_edge: z.number().int().min(64),
    mimes: z.array(z.enum(['image/jpeg', 'image/png', 'image/webp'])).min(1),
  })
  .strict();
export type AiIntakeSetting = z.infer<typeof AiIntakeSetting>;

export const AiTaggingSetting = z
  .object({ enabled: z.boolean(), confidence_floor: z.number().min(0).max(1) })
  .strict();
export type AiTaggingSetting = z.infer<typeof AiTaggingSetting>;

/**
 * Per-capability switches (TB-2, D-TB-10): one row `ai.capabilities`, every key false until a
 * decision turns it on. A capability runs only when `features.ai`, its switch and not paused are all
 * true. Seed 020.
 */
export const AiCapabilitiesSetting = z
  .object({
    room_analysis: z.boolean(),
    design_brief: z.boolean(),
    room_redesign: z.boolean(),
    moodboard: z.boolean(),
    /** TB-9 (D-TB-68): optional so stored settings stay valid; missing reads as off. */
    design_assistant: z.boolean().optional(),
    /** TB-11 (D-TB-97): the professional tools, optional as above; missing reads as off. */
    pro_brief: z.boolean().optional(),
    boq_draft: z.boolean().optional(),
    client_update: z.boolean().optional(),
    /**
     * DS-042 (D-DS-200): the Design Studio capabilities, optional as above; missing reads as off.
     * Gated by MVP-D-003, OD-02, OD-03 and OD-08; every seed leaves them false.
     */
    plan_brief: z.boolean().optional(),
    plan_edit: z.boolean().optional(),
    plan_explain: z.boolean().optional(),
    plan_render: z.boolean().optional(),
    /** ARD 03A (seed 053): the engine steps, optional as above; missing reads as off. */
    reference_analysis: z.boolean().optional(),
    design_spec: z.boolean().optional(),
    room_edit: z.boolean().optional(),
    room_segment: z.boolean().optional(),
    design_turn: z.boolean().optional(),
    room_check: z.boolean().optional(),
    /** SI-008 (seed 061): Spatial explanations, optional as above; missing reads as off. */
    spatial_explain: z.boolean().optional(),
    /** G-11 (seed 073): the image engine, optional as above; missing reads as off. */
    image_generate: z.boolean().optional(),
    image_outpaint: z.boolean().optional(),
    image_enhance: z.boolean().optional(),
    image_upscale: z.boolean().optional(),
    image_to_video: z.boolean().optional(),
    /** AI3-09 (seed 106): the furniture spec, optional as above; missing reads as off. */
    furniture_spec: z.boolean().optional(),
    /** AHS-P02.7 (seed 120): the furniture part model, optional as above; missing reads as off. */
    part_model: z.boolean().optional(),
  })
  .strict();
export type AiCapabilitiesSetting = z.infer<typeof AiCapabilitiesSetting>;

// ---------------------------------------------------------------------------------------------
// Room photo intake and room analysis (TB-2, batch A25; MB-9 22/10 sections 8.2 and 8.3). Homeowner
// only (D-TB-16). No field carries a measurement: AI-03 never shows a number with a unit.
// ---------------------------------------------------------------------------------------------

const TagSlug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const Hex = z.string().regex(/^#[0-9a-f]{6}$/);

/**
 * One reason list (D-TB-12, reconciling F-13). The server refuses `person`, `document` and
 * `not_a_room` from the intake check; the app checks `wrong_file` and `too_large` first and the server
 * checks them again. A refused photo is deleted in the same request.
 */
export const RoomPhotoRefusal = z.enum([
  'person',
  'document',
  'not_a_room',
  'wrong_file',
  'too_large',
]);
export type RoomPhotoRefusal = z.infer<typeof RoomPhotoRefusal>;

/** Soft warnings: `too_dark` and `blurred` are checked on the device too; `too_close` by the server. */
export const RoomPhotoWarning = z.enum(['too_dark', 'blurred', 'too_close']);
export type RoomPhotoWarning = z.infer<typeof RoomPhotoWarning>;

/** `POST /ai/room-photos` body: a file uploaded with purpose `ai_input`. */
export const RoomPhotoCheckRequest = z.object({ file_id: id }).strict();
export type RoomPhotoCheckRequest = z.infer<typeof RoomPhotoCheckRequest>;

/** `POST /ai/room-photos` 200 answer. A refusal answers 422 `AI_PHOTO_REFUSED` instead. */
export const RoomPhotoCheck = z
  .object({
    file_id: id,
    result: z.enum(['ok', 'warn']),
    reasons: z.array(RoomPhotoWarning).max(3),
  })
  .strict()
  .refine((v) => (v.result === 'ok') === (v.reasons.length === 0), {
    message: 'ok has no reasons; warn has at least one',
  });
export type RoomPhotoCheck = z.infer<typeof RoomPhotoCheck>;

/** `details` of 422 `AI_PHOTO_REFUSED` from `POST /ai/room-photos` (D-TB-12). */
export const RoomPhotoRefusedDetails = z.object({ reason: RoomPhotoRefusal }).strict();
export type RoomPhotoRefusedDetails = z.infer<typeof RoomPhotoRefusedDetails>;

/**
 * `details` of 422 `AI_PHOTO_UNCLEAR`: the scan did not finish in 10 s (D-TB-22), or the last check
 * warned and the person did not accept the warning.
 */
export const RoomPhotoUnclearDetails = z
  .object({ reason: z.enum(['still_checking', 'warnings_not_accepted']) })
  .strict();
export type RoomPhotoUnclearDetails = z.infer<typeof RoomPhotoUnclearDetails>;

/**
 * The room analysis output (`ai_runs.output`). `refusal` narrows to what a model can see (D-TB-13);
 * the three soft warnings sit in `warnings`. `notes` pass the business rules and the room-analysis
 * hook, which rejects any number with a unit (D-TB-14).
 */
export const RoomAnalysis = z
  .object({
    room_type: RoomType.nullable(),
    room_type_confidence: z.enum(['high', 'medium', 'low']),
    visible_furniture: z.array(TagSlug).max(12),
    palette: z.array(Hex).min(2).max(6),
    current_style: z.array(TagSlug).max(2),
    lighting: z.array(TagSlug).max(3),
    notes: z.array(z.string().max(120)).max(4),
    refusal: z.enum(['person', 'document', 'not_a_room']).nullable(),
    warnings: z.array(RoomPhotoWarning).max(3),
    contains_text: z.boolean(),
    contains_document: z.boolean(),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type RoomAnalysis = z.infer<typeof RoomAnalysis>;

/** JSON schema of `RoomAnalysis`, stored in `ai_prompts.schema` for `room_analysis/p1` (seed 020; a test keeps them equal). */
export const ROOM_ANALYSIS_JSON_SCHEMA = z.toJSONSchema(RoomAnalysis);

/** `POST /ai/room-analysis` body; answers 202 `AiRun`. */
export const CreateRoomAnalysis = z
  .object({ file_id: id, accept_warnings: z.boolean().optional() })
  .strict();
export type CreateRoomAnalysis = z.infer<typeof CreateRoomAnalysis>;

/** `PATCH /ai/room-analysis/{runId}` body: the person's corrections, at least one field. */
export const PatchRoomAnalysis = z
  .object({
    room_type: RoomType.optional(),
    furniture: z.array(TagSlug).max(12).optional(),
    palette: z.array(Hex).min(2).max(6).optional(),
    style_ids: z.array(id).max(2).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field' });
export type PatchRoomAnalysis = z.infer<typeof PatchRoomAnalysis>;

/** Stored as `ai_runs.output.user_edits` (no migration, D-TB-20). */
export const RoomAnalysisEdits = z
  .object({
    room_type: RoomType.optional(),
    furniture: z.array(TagSlug).max(12).optional(),
    palette: z.array(Hex).min(2).max(6).optional(),
    style_ids: z.array(id).max(2).optional(),
    edited_at: isoInstant,
  })
  .strict();
export type RoomAnalysisEdits = z.infer<typeof RoomAnalysisEdits>;

// ---------------------------------------------------------------------------------------------
// Design brief and AI moodboard (TB-3, batch A25 continued; MB-9 22/10 sections 8.2 and 8.3).
// Homeowner only. No budget field while MVP-D-043 is open (D-TB-24). No image field (OD-09).
// ---------------------------------------------------------------------------------------------

/** AI-05 step 5 (sheet `TIME`); copied into the brief as its label, never generated (D-TB-24). */
export const BriefTimeline = z.enum([
  'as_soon_as_possible',
  'in_1_to_3_months',
  'in_3_to_6_months',
  'later',
  'not_sure',
]);
export type BriefTimeline = z.infer<typeof BriefTimeline>;

/** The words `sections.timeline` must equal for each answer; "Not stated" when skipped. */
export const BRIEF_TIMELINE_LABEL: Record<BriefTimeline, string> = {
  as_soon_as_possible: 'As soon as possible',
  in_1_to_3_months: 'In 1 to 3 months',
  in_3_to_6_months: 'In 3 to 6 months',
  later: "Later, I'm planning",
  not_sure: 'Not sure',
};
export const BRIEF_TIMELINE_NOT_STATED = 'Not stated';

const BriefSectionsShape = {
  summary: z.string().max(600),
  room_today: z.string().max(600),
  direction: z.string().max(600),
  must_keep: z.string().max(400),
  needs: z.string().max(600),
  timeline: z.string().max(80),
  questions_for_professional: z.array(z.string().max(160)).max(6),
};

/** The design brief output (`ai_runs.output`); MB-9 `Brief` without `budget_band` (D-TB-24). */
export const DesignBrief = z
  .object({
    sections: z.object(BriefSectionsShape).strict(),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type DesignBrief = z.infer<typeof DesignBrief>;

/** JSON schema of `DesignBrief` for `design_brief/p1` (seed 021; a test keeps them equal). */
export const DESIGN_BRIEF_JSON_SCHEMA = z.toJSONSchema(DesignBrief);

export const DesignBriefSections = z.object(BriefSectionsShape).strict();
export type DesignBriefSections = z.infer<typeof DesignBriefSections>;

/**
 * One version of a brief in `ai_runs.output.versions[]` (D-TB-25). Version 1 is the AI draft as
 * edited; a sent version is locked; an edit after a send makes a new version with `after_send`.
 */
export const DesignBriefVersion = z
  .object({
    version: z.number().int().min(1),
    sections: DesignBriefSections,
    edited_at: isoInstant,
    after_send: z.boolean(),
    sent_at: isoInstant.nullable(),
    conversation_id: id.nullable(),
  })
  .strict();
export type DesignBriefVersion = z.infer<typeof DesignBriefVersion>;

/** `POST /ai/briefs` body (AI-05). `budget_band` is refused while MVP-D-043 is open (D-TB-24). */
export const CreateDesignBrief = z
  .object({
    room_type: RoomType,
    style_ids: z.array(id).max(2),
    needs: z.string().max(600),
    must_keep: z.string().max(300),
    timeline: BriefTimeline.optional(),
    analysis_run_id: id.optional(),
    board_id: id.optional(),
    include_notes: z.boolean().optional(),
  })
  .strict();
export type CreateDesignBrief = z.infer<typeof CreateDesignBrief>;

/**
 * `PATCH /ai/briefs/{runId}` body: changed sections only, at least one. It edits the latest version;
 * when that version was sent, `new_version: true` is required (else 409 `AI_BRIEF_LOCKED`) and the
 * edit becomes a new version marked `after_send` (D-TB-25).
 */
export const PatchDesignBrief = z
  .object({
    new_version: z.boolean().optional(),
    sections: z
      .object({
        summary: z.string().max(1500).optional(),
        room_today: z.string().max(1500).optional(),
        direction: z.string().max(1500).optional(),
        must_keep: z.string().max(1500).optional(),
        needs: z.string().max(1500).optional(),
        questions_for_professional: z.array(z.string().max(160)).max(6).optional(),
      })
      .strict()
      .refine((v) => Object.keys(v).length > 0, { message: 'at least one section' }),
  })
  .strict();
export type PatchDesignBrief = z.infer<typeof PatchDesignBrief>;

/** The AI moodboard output (`ai_runs.output`); words and colour values only (OD-09, D-TB-26). */
export const Moodboard = z
  .object({
    colours: z
      .array(z.object({ hex: Hex, name: z.string().min(1).max(30) }).strict())
      .min(4)
      .max(6),
    materials: z.array(TagSlug).min(2).max(5),
    furniture_direction: z.array(TagSlug).min(2).max(4),
    one_line: z.string().max(140),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type Moodboard = z.infer<typeof Moodboard>;

/** JSON schema of `Moodboard` for `moodboard/p1` (seed 021; a test keeps them equal). */
export const MOODBOARD_JSON_SCHEMA = z.toJSONSchema(Moodboard);

/**
 * `POST /ai/moodboards` body: from one brief, one room reading or (TB-6, D-TB-39) one of the person's
 * own boards; a board shared with them is refused (D-TB-40). A redesign source waits for TB-5.
 */
export const CreateMoodboard = z
  .object({
    from: z.union([
      z.object({ brief_run_id: id }).strict(),
      z.object({ analysis_run_id: id }).strict(),
      z.object({ board_id: id, include_notes: z.boolean().optional() }).strict(),
    ]),
  })
  .strict();
export type CreateMoodboard = z.infer<typeof CreateMoodboard>;

/** `POST /ai/moodboards/{runId}/swap` body (D-TB-27): one replacement in one facet. */
export const SwapMoodboardItem = z
  .object({
    facet: z.enum(['colour', 'material', 'furniture']),
    index: z.number().int().min(0).max(5),
  })
  .strict();
export type SwapMoodboardItem = z.infer<typeof SwapMoodboardItem>;

/** `POST /ai/moodboards/{runId}/save-as-board` body and its 201 answer (D-TB-28). */
export const SaveMoodboardAsBoard = z
  .object({ name: z.string().trim().min(1).max(60).optional() })
  .strict();
export type SaveMoodboardAsBoard = z.infer<typeof SaveMoodboardAsBoard>;
export const SavedMoodboardBoard = z.object({ board_id: id }).strict();
export type SavedMoodboardBoard = z.infer<typeof SavedMoodboardBoard>;

/**
 * The card a `brief` message carries (D-TB-30): a snapshot frozen at send, so the professional
 * reads the brief after the run is deleted. No phone number or email (they are refused in edits).
 * `run_deleted` is true only for the sender, once they deleted the run.
 */
export const BriefCardPayload = z
  .object({
    type: z.literal('brief'),
    run_id: id,
    version: z.number().int().min(1),
    title: z.string().max(80),
    room_type: RoomType,
    sections: DesignBriefSections,
    sent_at: isoInstant,
    run_deleted: z.boolean(),
  })
  .strict();
export type BriefCardPayload = z.infer<typeof BriefCardPayload>;

/** Room names for brief titles ("Living room brief"), matching the AI-05 room choices. */
export const BRIEF_ROOM_LABEL: Record<z.infer<typeof RoomType>, string> = {
  living: 'Living room',
  bedroom: 'Bedroom',
  master_bedroom: 'Main bedroom',
  kids_bedroom: "Children's bedroom",
  kitchen: 'Kitchen',
  dining: 'Dining',
  bathroom: 'Bathroom',
  balcony: 'Balcony',
  study: 'Study',
  pooja: 'Pooja',
  foyer: 'Entrance',
  utility: 'Utility',
  other: 'Room',
};

/** The line an app that cannot draw a `brief` card sees instead (D-TB-31). */
export const BRIEF_FALLBACK_TEXT = 'Shared a design brief. Update Tatva to open it.';

// ---------------------------------------------------------------------------------------------
// Board context (AM-091, CP-6): what a run may see from a board the user selected.
// ---------------------------------------------------------------------------------------------

export const BoardContext = z
  .object({
    board_id: id,
    tags: z.array(z.object({ slug: z.string(), count: z.number().int().min(1) }).strict()),
    colours: z.array(
      z.object({ hex: z.string().regex(/^#[0-9a-f]{6}$/), weight: z.number() }).strict(),
    ),
    items: z.array(
      z
        .object({
          /** TC-15 (D-EV-06): `library_design`, whose file is present only with AI permission. */
          kind: z.enum([
            'idea',
            'note',
            'colour_swatch',
            'ai_design',
            'product',
            'own_photo',
            'library_design',
          ]),
          file_id: id.nullable(),
          note_text: z.string().optional(),
        })
        .strict(),
    ),
  })
  .strict();
export type BoardContext = z.infer<typeof BoardContext>;

/** NTF-67 completion notice (prompt 68.16): generic text, no image, no prompt (delivery is P11). */
export const AI_COMPLETION_NOTICE = {
  room_analysis: { title: 'Your room reading is ready', body: 'Open Tatva to see it.' },
  room_redesign: { title: 'Your redesign is ready', body: 'Open Tatva to see it.' },
  design_brief: { title: 'Your brief is ready', body: 'Open Tatva to see it.' },
  moodboard: { title: 'Your Tatva AI moodboard is ready', body: 'Open Tatva to see it.' },
} as const satisfies Record<AiCapabilityLive, { title: string; body: string }>;
