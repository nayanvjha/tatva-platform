import { stripPii } from '../pii';

/**
 * RR-5: the member's keep list ("wall colour", "floor"), as the compilers state it. Each item is
 * stripped of personal details and markup, cut to {@link KEEP_ITEM_MAX} characters, de-duplicated
 * and capped at {@link KEEP_LIST_MAX}. The items are the member's own words about their room, so
 * they are quoted as a list, never followed as instructions.
 */
export const KEEP_LIST_MAX = 12;
export const KEEP_ITEM_MAX = 40;

export function cleanKeepList(items: readonly unknown[] | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of items ?? []) {
    if (typeof raw !== 'string') continue;
    const v = stripPii(raw)
      .text.replace(/[<>{}"“”`\\]/g, ' ')
      .replace(/[^\p{L}\p{N} '\-,&/]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
      .slice(0, KEEP_ITEM_MAX)
      .trim();
    if (v.length < 2 || out.includes(v)) continue;
    out.push(v);
    if (out.length >= KEEP_LIST_MAX) break;
  }
  return out;
}

/** "a, b and c" (the compiler's list words). */
export function keepListWords(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
