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
    else if (v && typeof v === 'object' && !Array.isArray(v))
      out[key] = redactForAudit(v as Record<string, unknown>);
    else out[key] = v;
  }
  return out;
}
