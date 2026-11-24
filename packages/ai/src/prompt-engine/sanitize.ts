import { INJECTION_RE } from '../injection';
import { stripPii } from '../pii';

/**
 * ARD 06: the person's words, made safe to quote inside the instruction: personal details
 * stripped, markup removed, double quotes replaced, cut to `max`. Words that look like an
 * instruction to the model (`INJECTION_RE`) are dropped whole and reported.
 */
export function sanitizeUserWords(
  text: string,
  max: number,
): { text: string; dropped: boolean; pii_removed: number } {
  const stripped = stripPii(text ?? '');
  const removed = stripped.removed.emails + stripped.removed.phones;
  const clean = stripped.text
    .replace(/[<>]/g, ' ')
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, Math.max(0, max));
  if (clean && INJECTION_RE.test(clean)) return { text: '', dropped: true, pii_removed: removed };
  return { text: clean, dropped: false, pii_removed: removed };
}
