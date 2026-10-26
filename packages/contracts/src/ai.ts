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
]);
export type AiCapability = z.infer<typeof AiCapability>;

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
]);
export type AiRunErrorCode = z.infer<typeof AiRunErrorCode>;

// ---------------------------------------------------------------------------------------------
// Member API (Batch A24)
// ---------------------------------------------------------------------------------------------

export const AiProgress = z
  .object({
    stage: AiStage,
    concept: z.number().int().min(1).optional(),
    of: z.number().int().min(1).optional(),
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

/** The six fixed reasons for an AI output report (prompt 68.15, ADM-21 type "AI output"). */
export const AiReportReason = z.enum([
  'misleading',
  'unsafe',
  'shows_people',
  'not_my_room',
  'offensive',
  'other',
]);
export type AiReportReason = z.infer<typeof AiReportReason>;

export const ReportAiOutput = z
  .object({
    output_id: id,
    reason: AiReportReason,
    note: z.string().trim().max(500).optional(),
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

export const AdminAiSettings = z
  .object({
    kill_switch: z.boolean().optional(),
    paused_capabilities: z.array(AiCapability).max(7).optional(),
    envelope_paise_month: z.number().int().min(0).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'empty_patch');
export type AdminAiSettings = z.infer<typeof AdminAiSettings>;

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
        fail: z.enum(['429', '5xx', 'timeout', 'policy', 'malformed', 'oversize']).optional(),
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

export const ImageEditRequest = z
  .object({
    capability: AiCapability,
    model_id: z.string().min(1).max(120),
    prompt_version: z.string().min(1).max(60),
    instruction: z.string().max(4000),
    images: z.array(AiFileRef).min(1).max(4),
    concepts: z.number().int().min(1).max(4),
    test: StructuredRequest.shape.test,
  })
  .strict();
export type ImageEditRequest = z.infer<typeof ImageEditRequest>;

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
}

export const CostEstimate = z
  .object({
    paise: z.number().int().min(0),
    /** The price line used, quoted from the provider page with its read date (21/11). */
    basis: z.string().max(300),
  })
  .strict();
export type CostEstimate = z.infer<typeof CostEstimate>;

export type AiOperation = 'analyseImage' | 'generateText' | 'editImage';

/**
 * Adapter failure. `kind` drives the J-30 retry and failover rules: only `rate_limited` and
 * `unavailable` are retried and may fail over; `policy` never retries (21/04 section 6.2).
 */
export type AiProviderErrorKind =
  'rate_limited' | 'unavailable' | 'timeout' | 'policy' | 'malformed' | 'oversize' | 'refused';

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
  analyseImage(req: StructuredRequest): Promise<StructuredResult>;
  generateText(req: StructuredRequest): Promise<StructuredResult>;
  editImage(req: ImageEditRequest): Promise<ImageResult>;
  estimate(op: AiOperation, req: StructuredRequest | ImageEditRequest): CostEstimate;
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
  })
  .strict();
export const AiRoutesSetting = z.partialRecord(AiCapability, AiRoute);
export type AiRoutesSetting = z.infer<typeof AiRoutesSetting>;

export const AiLimitsSetting = z.partialRecord(
  AiCapability,
  z
    .object({
      count: z.number().int().min(0),
      period_days: z.number().int().min(1).max(366),
      warn_at: z.number().int().min(0).default(2),
    })
    .strict(),
);
export type AiLimitsSetting = z.infer<typeof AiLimitsSetting>;

export const AiEnvelopeSetting = z.number().int().min(0);
export const AiKillSwitchSetting = z.boolean();
export const AiPausedCapabilitiesSetting = z.array(AiCapability);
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

export const AiTimeoutsSetting = z.partialRecord(
  AiCapability,
  z.number().int().min(1000).max(900000),
);
export type AiTimeoutsSetting = z.infer<typeof AiTimeoutsSetting>;

export const AiConcurrencySetting = z.partialRecord(AiCapability, z.number().int().min(1).max(32));
export type AiConcurrencySetting = z.infer<typeof AiConcurrencySetting>;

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
          kind: z.enum(['idea', 'note', 'colour_swatch', 'ai_design', 'product', 'own_photo']),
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
  moodboard: { title: 'Your AI moodboard is ready', body: 'Open Tatva to see it.' },
} as const satisfies Record<AiCapabilityLive, { title: string; body: string }>;
