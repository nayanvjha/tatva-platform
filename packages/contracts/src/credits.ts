import { z } from 'zod';
import { AiCapability } from './ai';

/**
 * G-24 (D-G-10 default; DATA_MODEL section 7): credits. Every member has a balance; AI runs that
 * spend cost credits priced per capability; a run that stores nothing is not charged; staff grant
 * or revoke with a reason. Credits are shown as credits, never as rupees (D-EC-0601). No payment:
 * MVP-D-002 is not recorded, so there are no plans, top-ups or checkout.
 */
export const CreditLedgerKind = z.enum(['grant', 'revoke', 'starter', 'charge', 'refund']);
export type CreditLedgerKind = z.infer<typeof CreditLedgerKind>;

export const CreditBalance = z
  .object({
    balance: z.number().int().min(0),
    /** Credits already promised to runs still going (they are charged only when they finish). */
    held: z.number().int().min(0),
    /** `balance - held`: what a new run can use. */
    available: z.number().int(),
    enabled: z.boolean(),
    /** Credits per priced capability (a capability not listed is free), for the price line. */
    prices: z.partialRecord(AiCapability, z.number().int().min(0)),
  })
  .strict();
export type CreditBalance = z.infer<typeof CreditBalance>;

export const CreditLedgerEntry = z
  .object({
    id: z.uuid(),
    kind: CreditLedgerKind,
    amount: z.number().int(),
    balance_after: z.number().int().min(0),
    capability: AiCapability.nullable(),
    ai_run_id: z.uuid().nullable(),
    /** Staff rows only, and only to staff readers. */
    reason: z.string().nullable(),
    created_at: z.string(),
  })
  .strict();
export type CreditLedgerEntry = z.infer<typeof CreditLedgerEntry>;

export const CreditLedgerQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
export type CreditLedgerQuery = z.infer<typeof CreditLedgerQuery>;

export const CreditLedgerPage = z
  .object({ data: z.array(CreditLedgerEntry), next_cursor: z.string().nullable() })
  .strict();
export type CreditLedgerPage = z.infer<typeof CreditLedgerPage>;

/** A staff grant (positive) or revoke (negative). Super admin only; the reason is audited. */
export const CreditGrantCreate = z
  .object({
    amount: z
      .number()
      .int()
      .min(-100_000)
      .max(100_000)
      .refine((n) => n !== 0, 'amount_not_zero'),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type CreditGrantCreate = z.infer<typeof CreditGrantCreate>;

export const CreditPrice = z
  .object({
    capability: AiCapability,
    credits: z.number().int().min(0).max(10_000),
    provisional: z.boolean(),
    basis: z.string(),
    updated_at: z.string(),
  })
  .strict();
export type CreditPrice = z.infer<typeof CreditPrice>;
export const CreditPriceList = z.object({ data: z.array(CreditPrice) }).strict();

export const CreditPriceUpdate = z
  .object({
    credits: z.number().int().min(0).max(10_000),
    provisional: z.boolean(),
    basis: z.string().trim().min(3).max(500),
  })
  .strict();
export type CreditPriceUpdate = z.infer<typeof CreditPriceUpdate>;

/** `credits` (seed 088): a one-time grant on first AI use, off (0) until the founder sets it. */
export const CreditsSetting = z
  .object({ starter_grant: z.number().int().min(0).max(10_000) })
  .strict();
export type CreditsSetting = z.infer<typeof CreditsSetting>;

/** `ai.fx.inr_per_usd` (seed 088, TD-22): the rate every adapter estimate uses, with its source. */
export const AiFxSetting = z
  .object({
    inr_per_usd: z.number().min(1).max(1000),
    source: z.string().min(3).max(300),
    read: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export type AiFxSetting = z.infer<typeof AiFxSetting>;

/**
 * The rule for a capability's price once live runs exist (D-G-10 default): one credit per ten rupees
 * of the median provider cost, rounded up, at least one. Until then prices are provisional.
 */
export function creditsFromCost(medianPaise: number): number {
  return Math.max(1, Math.ceil(medianPaise / 1000));
}

/** The price line on every AI submit, words from the API's numbers (never hard-coded figures). */
export function creditPriceLine(price: number, available: number): string {
  if (price === 0) return 'This does not use credits.';
  return `Uses ${price} ${price === 1 ? 'credit' : 'credits'}. You have ${available}.`;
}

export const INSUFFICIENT_CREDITS_WORDS =
  'You do not have enough credits for this. Ask Tatva support for more credits.';
export const PAYMENTS_NOT_SET_UP = 'Payments are not set up yet.';

// ---------------------------------------------------------------------------------------------
// G-25: console reads (all read-only; no key value anywhere).

export const AdminAiSpend = z
  .object({
    month_start: z.string(),
    envelope_paise: z.number().int().nullable(),
    reserved_paise: z.number().int().min(0),
    spent_paise: z.number().int().min(0),
    by_capability: z.array(
      z
        .object({
          capability: AiCapability,
          runs: z.number().int().min(0),
          done: z.number().int().min(0),
          failed: z.number().int().min(0),
          spent_paise: z.number().int().min(0),
          credits_charged: z.number().int().min(0),
          data_left_india: z.number().int().min(0),
        })
        .strict(),
    ),
    /** The estimate basis for every figure (adapter price lines at the settings rate). */
    basis: z.string(),
  })
  .strict();
export type AdminAiSpend = z.infer<typeof AdminAiSpend>;

export const AdminQueueRow = z
  .object({
    name: z.string(),
    waiting: z.number().int().min(0),
    active: z.number().int().min(0),
    delayed: z.number().int().min(0),
    failed: z.number().int().min(0),
    /** Seconds the oldest waiting job has waited; null when none waits. */
    oldest_waiting_s: z.number().int().min(0).nullable(),
    failed_recent: z.array(
      z
        .object({
          job: z.string(),
          attempts: z.number().int().min(0),
          /** The error's class only (no message: it can hold data). */
          error_class: z.string().max(80),
          /** Ids from the job data only (keys ending in `id`). */
          ids: z.record(z.string(), z.string()),
          failed_at: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export const AdminQueues = z
  .object({ available: z.boolean(), queues: z.array(AdminQueueRow), checked_at: z.string() })
  .strict();
export type AdminQueues = z.infer<typeof AdminQueues>;

export const AdminAuditQuery = z
  .object({
    actor_id: z.uuid().optional(),
    action: z
      .string()
      .regex(/^[a-z][a-z0-9_.]{0,80}$/)
      .optional(),
    entity_id: z.uuid().optional(),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
    cursor: z
      .string()
      .regex(/^\d{1,19}$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type AdminAuditQuery = z.infer<typeof AdminAuditQuery>;

export const AdminAuditRow = z
  .object({
    /** The audit row number (a bigint, newest highest); also the page cursor. */
    id: z.string().regex(/^\d{1,19}$/),
    created_at: z.string(),
    actor_type: z.string(),
    actor_id: z.uuid().nullable(),
    action: z.string(),
    entity_type: z.string(),
    entity_id: z.uuid().nullable(),
    reason: z.string().nullable(),
  })
  .strict();
export const AdminAuditPage = z
  .object({ data: z.array(AdminAuditRow), next_cursor: z.string().nullable() })
  .strict();
export type AdminAuditPage = z.infer<typeof AdminAuditPage>;

// G-26: the dead-letter list (ids only; never URLs, keys or member text).
export const AdminJobFailure = z
  .object({
    id: z.uuid(),
    queue: z.string(),
    job_name: z.string(),
    job_id: z.string(),
    attempts: z.number().int(),
    error_class: z.string(),
    error_code: z.string().nullable(),
    object_ref: z.record(z.string(), z.string()),
    status: z.enum(['open', 'retried', 'discarded']),
    created_at: z.string(),
    handled_at: z.string().nullable(),
  })
  .strict();
export type AdminJobFailure = z.infer<typeof AdminJobFailure>;
export const AdminJobFailureList = z
  .object({ data: z.array(AdminJobFailure), enabled: z.boolean() })
  .strict();
export type AdminJobFailureList = z.infer<typeof AdminJobFailureList>;
export const AdminJobFailureQuery = z
  .object({
    status: z.enum(['open', 'retried', 'discarded']).default('open'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type AdminJobFailureQuery = z.infer<typeof AdminJobFailureQuery>;

/** `ops.job_failures` (seed 089): how long handled and open dead-letter rows are kept. */
export const JobFailuresSetting = z
  .object({ retention_days: z.number().int().min(7).max(365) })
  .strict();

/** G-25 gap: `POST /admin/ai/providers/{name}/health`, a model lookup only; repeat clicks within a minute reuse the answer. */
export const AdminProviderHealth = z
  .object({
    provider: z.string(),
    ok: z.boolean(),
    latency_ms: z.number().int().min(0),
    checked_at: z.string(),
    cached: z.boolean(),
  })
  .strict();
export type AdminProviderHealth = z.infer<typeof AdminProviderHealth>;
