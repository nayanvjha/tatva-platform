/*
 * T2 lock elements (phone half): "Keep parts and redesign the rest". The pure rules behind the
 * sheet and the "Kept:" line, so they are tested without a screen. The server (T2-LOCK-REPORT
 * sections 1 and 2) stores at most 8 locks, all from one generated version; the 12 named elements
 * and the free-text rule come from `@tatva/contracts`, so the phone never accepts what the server
 * refuses.
 */

import {
  ELEMENT_LOCKS_MAX,
  LOCK_ELEMENTS,
  LockElement,
  type LockElementName,
  type UpdateWorkspaceLocks,
  type WorkspaceLocks,
} from '@tatva/contracts';
import type { WsFailure } from '@/lib/workspace';
import { refusalOf, type Refusal } from './workspace-model';
import { t, type WsKey } from './workspace-copy';

export { ELEMENT_LOCKS_MAX, LOCK_ELEMENTS };

/** The words for one element: the named label, else the member's own words as stored. */
export function lockLabel(element: string): string {
  return (LOCK_ELEMENTS as readonly string[]).includes(element)
    ? t(`ws.lock.el.${element as LockElementName}` as WsKey)
    : element;
}

/** "bed, walls and the brass mirror" style list for the "Kept:" line (lower case, as stored). */
export function keptList(elements: readonly string[]): string {
  const words = elements.map((e) => lockLabel(e).toLowerCase());
  return words.join(', ');
}

/** The "Kept: bed, walls" line for the shown design, or null when its version holds no locks. */
export function keptLine(locks: WorkspaceLocks | null, versionId: string | null): string | null {
  if (!locks || !versionId || locks.source_version_id !== versionId || locks.locks.length === 0)
    return null;
  return t('ws.lock.kept', { items: keptList(locks.locks.map((l) => l.element)) });
}

/** The free text cleaned as the server cleans it, or null when it would be refused. */
export function cleanFreeText(raw: string): string | null {
  if (!raw.trim()) return null;
  const r = LockElement.safeParse(raw);
  return r.success ? r.data : null;
}

/** The picked elements for one version: chips first (in the named order), then the free text. */
export function pickedElements(chips: readonly string[], free: string): string[] {
  const out = LOCK_ELEMENTS.filter((e) => chips.includes(e)) as string[];
  const extra = cleanFreeText(free);
  if (extra && !out.includes(extra)) out.push(extra);
  return out;
}

/** Whether one more chip can be ticked (the free text counts toward the 8 too). */
export function canAddMore(chips: readonly string[], free: string): boolean {
  return pickedElements(chips, free).length < ELEMENT_LOCKS_MAX;
}

/** The `PUT` body for these elements of one version (an empty list clears). */
export function locksBody(elements: readonly string[], versionId: string): UpdateWorkspaceLocks {
  return { locks: elements.map((element) => ({ element, source_version_id: versionId })) };
}

/** The sheet's starting picks: the saved ones when they are from this version, else none. */
export function startingPicks(
  locks: WorkspaceLocks | null,
  versionId: string,
): { chips: string[]; free: string } {
  if (!locks || locks.source_version_id !== versionId) return { chips: [], free: '' };
  const named = locks.locks
    .map((l) => l.element)
    .filter((e) => (LOCK_ELEMENTS as readonly string[]).includes(e));
  const other = locks.locks.map((l) => l.element).find((e) => !named.includes(e)) ?? '';
  return { chips: named, free: other };
}

/** Whether the picks differ from what the server holds for this version. */
export function picksChanged(
  locks: WorkspaceLocks | null,
  versionId: string,
  elements: readonly string[],
): boolean {
  const saved =
    locks && locks.source_version_id === versionId ? locks.locks.map((l) => l.element) : [];
  if (saved.length !== elements.length) return true;
  return elements.some((e) => !saved.includes(e));
}

/** The saved locks belong to another design (picking here would replace them). */
export function fromOtherDesign(locks: WorkspaceLocks | null, versionId: string): boolean {
  return !!locks && locks.locks.length > 0 && locks.source_version_id !== versionId;
}

/**
 * What a lock answer means. `no_locks`, `not_generated`, a missing version and the 503 while the
 * lock-aware instructions are off get their own words; the 503 is `lock_off` (never the screen's
 * "not set up", since plain Generate still works). Everything else is the Generate refusal, so the
 * use limit, consent, a run in progress and a pause read as they do on the Generate bar.
 */
export type LockRefusal =
  | { kind: 'no_locks'; text: string }
  | { kind: 'lock_off'; text: string }
  | { kind: 'not_generated'; text: string }
  | { kind: 'gone'; text: string }
  | { kind: 'offline'; text: string }
  | { kind: 'generate'; refusal: Refusal; text: string };

const ruleOf = (r: Pick<WsFailure, 'details'>): string | null => {
  const issues = r.details.issues;
  if (!Array.isArray(issues)) return null;
  const hit = issues.find(
    (i): i is { rule: string } =>
      !!i && typeof i === 'object' && typeof (i as { rule?: unknown }).rule === 'string',
  );
  return hit ? hit.rule : null;
};

export function lockRefusalOf(r: WsFailure): LockRefusal {
  if (r.status === 0 && r.code === 'NETWORK')
    return { kind: 'offline', text: t('ws.lock.offline') };
  if (r.code === 'VALIDATION_FAILED') {
    const rule = ruleOf(r);
    if (rule === 'no_locks') return { kind: 'no_locks', text: t('ws.lock.no_locks') };
    if (rule === 'not_generated')
      return { kind: 'not_generated', text: t('ws.lock.not_generated') };
  }
  if (r.code === 'NOT_FOUND') return { kind: 'gone', text: t('ws.lock.gone') };
  if (r.code === 'AI_DISABLED' && r.details.reason === 'not_set_up')
    return { kind: 'lock_off', text: t('ws.lock.off') };
  const refusal = refusalOf(r);
  return { kind: 'generate', refusal, text: refusal.text };
}
