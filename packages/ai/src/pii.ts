/**
 * PII strip before any cross-border call (21/10 section 12 rule 10, prompt 09 section 10 item 3).
 * Phone numbers (Indian formats and international) and email addresses become a fixed token.
 * EXIF is already stripped by J-12; this covers text the person typed and string params.
 */

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/**
 * +91 or 0 prefixes, 10-digit mobiles starting 6 to 9 with optional spaces or dashes, landlines with an
 * STD code, and any other run of 8 or more digits with separators.
 */
const PHONE =
  /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{3,5}(?:[\s-]?\d{2,4})?/g;

export const REDACTED_EMAIL = '[email removed]';
export const REDACTED_PHONE = '[number removed]';

function digits(s: string): number {
  return s.replace(/\D/g, '').length;
}

/** Strips emails and phone-like digit runs (8 or more digits). Returns the text and what was removed. */
export function stripPii(text: string): {
  text: string;
  removed: { emails: number; phones: number };
} {
  let emails = 0;
  let phones = 0;
  let out = text.replace(EMAIL, () => {
    emails += 1;
    return REDACTED_EMAIL;
  });
  out = out.replace(PHONE, (m) => {
    if (digits(m) < 8) return m;
    phones += 1;
    return REDACTED_PHONE;
  });
  return { text: out, removed: { emails, phones } };
}

/** A whole-string UUID (a run, board or file id in params) is an id, never a phone number. */
const UUID_VALUE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * RR-1: a whole-string hex value of 16 to 128 characters with at least one letter is a machine hash
 * or nonce (a sha256 run nonce, a dashless UUID), never a phone number. Without this, a nonce with
 * 8 digits in a row was rewritten to "[number removed]", grew past 64 characters, failed the
 * worker's GenerationSpec check and ended the run as INTERNAL (staging runs 61999e92, d2c0e26f).
 * A digits-only value is not exempt, so a typed phone number is still removed.
 */
const HEX_TOKEN_VALUE = /^(?=[0-9a-f]*[a-f])[0-9a-f]{16,128}$/i;

/** Whether a params string is an id or machine token that must pass through unchanged. */
export function isMachineToken(value: string): boolean {
  return UUID_VALUE.test(value) || HEX_TOKEN_VALUE.test(value);
}

/**
 * Applies `stripPii` to every string value of a params object, recursively (arrays and objects). A value
 * that is exactly a UUID is kept: its digit runs look like a phone number but it is an id (TB-3 found a
 * brief run id in moodboard params rewritten to "[number removed]").
 */
export function stripPiiDeep<T>(value: T): T {
  if (typeof value === 'string') return (isMachineToken(value) ? value : stripPii(value).text) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => stripPiiDeep(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, stripPiiDeep(v)]),
    ) as T;
  }
  return value;
}
