/**
 * Log redaction for AI work (prompt 09 section 10 item 11): only ids, tokens, cost, latency and codes
 * reach a log line or Sentry. Prompt text, image bytes, URLs and provider payloads never do.
 */

export const AI_LOG_KEYS = [
  'run_id',
  'capability',
  'provider',
  'model_id',
  'region',
  'prompt_version',
  'status',
  'attempt',
  'tokens_in',
  'tokens_out',
  'images_out',
  'cost_paise',
  'latency_ms',
  'error_code',
  'stage',
  'job',
  // ARD 13 (D-ARD-20): the per-stage line carries the event outcome and the API request id.
  'outcome',
  'request_id',
] as const;
type AiLogKey = (typeof AI_LOG_KEYS)[number];

const ALLOWED = new Set<string>(AI_LOG_KEYS);

/** Keeps only allow-listed keys with primitive values; everything else is dropped, never truncated. */
export function redactForLog(
  fields: Record<string, unknown>,
): Partial<Record<AiLogKey, string | number | boolean>> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!ALLOWED.has(k)) continue;
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && v.length <= 120 && !/^https?:\/\//i.test(v)) out[k] = v;
  }
  return out;
}
