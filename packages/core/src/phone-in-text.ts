/**
 * Finds Indian mobile numbers typed into a message (MSG-015, UT-13, MVP-D-084). The check runs
 * on the client only (10 line 437): it decides whether to show the one-time notice; the message
 * is sent as typed (D-P9-02). It looks for ten digits starting 6 to 9, optionally after +91, 91
 * or 0, written with spaces, dots, dashes or brackets between digits. Prices, dates, pin codes,
 * years and measurements are not numbers of that shape and are ignored.
 */

/** A run of digits with the separators people type inside numbers, starting at a digit or +. */
const CANDIDATE = /\+?\d(?:[\d\s().-]{8,20}\d)?/g;

export interface PhoneMatch {
  start: number;
  end: number;
  text: string;
}

function asMobile(candidate: string): boolean {
  // A separator run longer than two characters (for example "10 - 12") is a list, not a number.
  if (/[\s().-]{3,}/.test(candidate)) return false;
  let digits = candidate.replace(/\D/g, '');
  if (candidate.startsWith('+')) {
    if (!digits.startsWith('91')) return false;
    digits = digits.slice(2);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits.length === 10 && /^[6-9]/.test(digits);
}

export function findPhoneNumbers(text: string): PhoneMatch[] {
  const found: PhoneMatch[] = [];
  for (const m of text.matchAll(CANDIDATE)) {
    const raw = m[0].replace(/[\s().-]+$/, '');
    const start = m.index ?? 0;
    // Digits glued to letters or more digits on either side are part of something else.
    const before = text[start - 1] ?? '';
    const after = text[start + raw.length] ?? '';
    if (/[\p{L}\d]/u.test(before) || /[\p{L}\d]/u.test(after)) continue;
    if (asMobile(raw)) found.push({ start, end: start + raw.length, text: raw });
  }
  return found;
}

export const containsPhoneNumber = (text: string) => findPhoneNumbers(text).length > 0;

/**
 * The number with all but the first two and last three digits hidden, as the notice samples
 * draw it (QA-04): "98••• ••210". Display only; the message itself is never changed.
 */
export function maskPhoneNumber(match: string): string {
  const digits = match.replace(/\D/g, '').slice(-10);
  return `${digits.slice(0, 2)}••• ••${digits.slice(7)}`;
}
