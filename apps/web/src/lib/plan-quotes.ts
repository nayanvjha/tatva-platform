import { PlanQuoteList, type PlanQuoteLink } from '@tatva/contracts';
import { readLink } from '@/components/plan-studio/account/link';
import { memberFetch } from './member-api';

/**
 * EC-016 (D-EC-1603): the quotations a professional sent for this design, read for the estimate
 * view so they sit beside the indicative estimate and are never added to it (spec 12.9 rule 2).
 * The list is BF-131's `GET /plans/:id/quotes` (owner only, 404 while `features.plan_quotes` is
 * off). Read only: linking a quotation from a conversation is stage 2 (D-EC-1604).
 *
 * States: `local` (the design is only in this browser, so no professional can have quoted on it),
 * `loading`, `off` (404: not set up yet), `signed_out` (401), `error` (any other failure) and
 * `ready` (possibly empty).
 */
export type QuotesState =
  | { state: 'local' }
  | { state: 'loading' }
  | { state: 'off' }
  | { state: 'signed_out' }
  | { state: 'error' }
  | { state: 'ready'; quotes: PlanQuoteLink[] };

/** The account plan id for a browser design, or null when it is kept on this device only. */
export function accountPlanId(devicePlanId: string): string | null {
  const link = readLink(devicePlanId);
  if (!link) return null;
  // A viewer or commenter never owns the plan; the owner-only list would answer 404.
  if (link.role && link.role !== 'owner') return null;
  return link.moved_to;
}

export async function readPlanQuotes(
  devicePlanId: string,
  fetcher?: typeof fetch,
): Promise<QuotesState> {
  const id = accountPlanId(devicePlanId);
  if (!id) return { state: 'local' };
  const res = await memberFetch(
    `/plans/${encodeURIComponent(id)}/quotes`,
    PlanQuoteList,
    {},
    // undefined takes memberFetch's default (the page's fetch).
    fetcher as typeof fetch,
  );
  if (res.ok) return { state: 'ready', quotes: res.data.data };
  if (res.status === 404) return { state: 'off' };
  if (res.status === 401) return { state: 'signed_out' };
  return { state: 'error' };
}

/**
 * W0.02 (I16, register 5): the words for a refused accept of a quote made for an older plan version,
 * in the ESTIMATE_STALE style of the project record. Both numbers are written in text, so the alert
 * never depends on colour. Read from a `QUOTE_STALE` answer of `POST /plans/:id/quotes/:linkId/accept`;
 * null for any other answer or when a version number is missing.
 */
export function quoteStaleMessage(res: {
  ok: boolean;
  code?: string;
  details?: Record<string, unknown>;
}): string | null {
  if (res.ok || res.code !== 'QUOTE_STALE') return null;
  const quote = res.details?.quote_version;
  const current = res.details?.current_version;
  if (!Number.isInteger(quote) || !Number.isInteger(current)) return null;
  return `This quote is for version ${String(quote)}; the plan is now at version ${String(current)}. Ask for a new quote.`;
}
