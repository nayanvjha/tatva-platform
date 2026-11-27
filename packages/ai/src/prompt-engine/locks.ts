import { ELEMENT_LOCKS_MAX, LOCK_ELEMENTS } from '@tatva/contracts';
import type { CompilerFragmentsV12 } from './fragments';
import { cleanKeepList, keepListWords } from './keep-list';

/**
 * T2 lock elements: the element names a regenerate keeps from the chosen design. Named elements
 * (`LOCK_ELEMENTS`) use the c12 item words; anything else is the member's own words, cleaned as the
 * keep list is (no personal details or markup, 40 characters) and quoted, never followed as an
 * instruction. De-duplicated and capped at `ELEMENT_LOCKS_MAX`.
 */
export function cleanLocks(items: readonly unknown[] | null | undefined): string[] {
  return cleanKeepList(items).slice(0, ELEMENT_LOCKS_MAX);
}

const NAMED = new Set<string>(LOCK_ELEMENTS);

/** The words for one lock: the c12 item words, or the member's words in quotes. */
export function lockWords(f: CompilerFragmentsV12, element: string): string {
  return NAMED.has(element)
    ? f[`locks.item.${element}` as keyof CompilerFragmentsV12]
    : `"${element}"`;
}

/** True when a lock keeps the walls (the named element, or words such as "wall colour"). */
export function locksKeepWalls(locks: readonly string[]): boolean {
  return cleanLocks(locks).some(
    (k) =>
      k === 'walls' ||
      /\b(walls|wall colou?rs?|wall paint|paint|wall finish|wallpaper|wall texture)\b/i.test(k),
  );
}

/** The locks block (`short`: the compact wording), or '' with no locks. */
export function locksBlock(
  f: CompilerFragmentsV12,
  locks: readonly string[],
  short = false,
): string {
  const items = cleanLocks(locks);
  if (items.length === 0) return '';
  return f[short ? 'locks.block_short' : 'locks.block'].replace(
    '{items}',
    keepListWords(items.map((e) => lockWords(f, e))),
  );
}
