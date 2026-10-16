/**
 * 07 principle 8 / 08 §1.14: audit `before` and `after` carry changed field names and
 * non-personal values; personal values are written as "[redacted]".
 */
export const PERSONAL_FIELDS = new Set([
  'phone',
  'name',
  'email',
  'display_name',
  'business_name',
  'headline',
  'bio',
  'gstin',
  'coa_registration_no',
  'body',
  'message',
  'note',
  'notes',
  'caption',
  'description',
  'title',
  'topic',
  'declined_note',
  'cancel_reason',
  'references_data',
  'id_number',
  // P7 verification (D-P7-03, D-P7-10): sealed values, their display hints and staff notes.
  'id_number_enc',
  'id_number_hmac',
  'id_number_last4',
  'name_enc',
  'phone_enc',
  'phone_last4',
  'relation',
  'decision_note',
  'outcome_note',
  'proposed_changes',
  'ip',
  'user_agent',
  'token',
  'password',
  'otp_code',
]);

export const REDACTED = '[redacted]';

export function redactForAudit(
  value: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!value) return null;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (PERSONAL_FIELDS.has(key)) out[key] = REDACTED;
    else out[key] = redactValue(v);
  }
  return out;
}

/** Objects and objects inside arrays are redacted too (a list of documents or references). */
function redactValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactValue);
  if (v && typeof v === 'object') return redactForAudit(v as Record<string, unknown>);
  return v;
}
