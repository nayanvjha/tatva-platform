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
    amount: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'amount_not_zero'),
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
export const CreditsSetting = z.object({ starter_grant: z.number().int().min(0).max(10_000) }).strict();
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
