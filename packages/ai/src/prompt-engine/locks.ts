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

const KEEPS = {
  bedding: /\b(beds?|bedding|bedsheets?|duvets?|quilts?|cushions?|throws?)\b/i,
  rug: /\b(rugs?|carpets?|dhurries?|durries?)\b/i,
  curtains: /\b(curtains?|blinds?|drapes?)\b/i,
  lamps: /\b(lighting|lamps?|lights?|pendants?|chandeliers?)\b/i,
  decor: /\b(decor|art|wall art|paintings?|frames?|plants?)\b/i,
} as const;

/**
 * The "what must change" sentence: only movable and soft things (bedding, rug, curtains, lamps,
 * decor and wall art), each left out when a lock keeps it, and a new finish on the walls only when
 * the walls are neither locked nor kept (`wallsKept`: the member's wall setting or chat keep list).
 * The floor, doors, windows and built-ins are never listed: the preservation rules hold them.
 * '' when every one is locked.
 */
export function locksChange(
  f: CompilerFragmentsV12,
  locks: readonly string[],
  wallsKept = false,
): string {
  const items = cleanLocks(locks);
  const kept = (re: RegExp) => items.some((k) => re.test(k));
  const parts: string[] = [];
  for (const k of ['bedding', 'rug', 'curtains', 'lamps', 'decor'] as const)
    if (!kept(KEEPS[k])) parts.push(f[`locks.change.${k}`]);
  if (!wallsKept && !locksKeepWalls(items))
    parts.push(f['locks.change.surfaces'].replace('{items}', f['locks.surface.walls']));
  return parts.length ? f['locks.change'].replace('{items}', keepListWords(parts)) : '';
}

/** The locks block (`short`: the compact wording), or '' with no locks. */
export function locksBlock(
  f: CompilerFragmentsV12,
  locks: readonly string[],
  short = false,
  wallsKept = false,
): string {
  const items = cleanLocks(locks);
  if (items.length === 0) return '';
  const keep = f[short ? 'locks.block_short' : 'locks.block'].replace(
    '{items}',
    keepListWords(items.map((e) => lockWords(f, e))),
  );
  const change = locksChange(f, items, wallsKept);
  return change ? `${keep} ${change}` : keep;
}
