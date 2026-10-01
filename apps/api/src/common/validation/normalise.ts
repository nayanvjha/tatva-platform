/**
 * 08 §1.10 V-2: strings are Unicode NFC, trimmed, and stripped of control characters
 * (newline is kept; single-line fields reject it in their schema). Applied to every
 * string in a request body, query or path before zod validation.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_NEWLINE = /[\u0000-\u0009\u000B-\u001F\u007F]/g;

export function normaliseString(value: string): string {
  return value.normalize('NFC').replace(CONTROL_EXCEPT_NEWLINE, '').trim();
}

export function normaliseInput(value: unknown): unknown {
  if (typeof value === 'string') return normaliseString(value);
  if (Array.isArray(value)) return value.map(normaliseInput);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, normaliseInput(v)]),
    );
  }
  return value;
}
