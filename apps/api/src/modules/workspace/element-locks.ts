import { cleanLocks } from '@tatva/ai';
import { ElementLock } from '@tatva/contracts';

/**
 * T2 lock elements: the server-owned `design_projects.workspace_settings.element_locks` key. It is
 * never part of the draft (`WorkspaceSettings`): `draft()` leaves it out and `saveDraft` keeps it,
 * as RR-8 does for the room options. Shape: `{ source_version_id, locks: [{ element,
 * source_version_id }], updated_at }`.
 */
export const LOCKS_KEY = 'element_locks';

export interface StoredLocks {
  source_version_id: string | null;
  locks: ElementLock[];
  updated_at: string | null;
}

/** The stored locks, or none for anything that does not parse. */
export function storedLocks(settings: Record<string, unknown> | null | undefined): StoredLocks {
  const raw = settings?.[LOCKS_KEY];
  if (!raw || typeof raw !== 'object')
    return { source_version_id: null, locks: [], updated_at: null };
  const r = raw as Record<string, unknown>;
  const locks = Array.isArray(r.locks)
    ? r.locks.flatMap((l) => {
        const p = ElementLock.safeParse(l);
        return p.success ? [p.data] : [];
      })
    : [];
  const source = locks[0]?.source_version_id ?? null;
  return {
    source_version_id: source,
    locks: locks.filter((l) => l.source_version_id === source),
    updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
  };
}

/**
 * One lock per element, in the order given (the compiler cleans each the same way, so two spellings
 * that clean to the same words are one lock).
 */
export function dedupeLocks(locks: readonly ElementLock[]): ElementLock[] {
  const seen = new Set<string>();
  const out: ElementLock[] = [];
  for (const l of locks) {
    const key = cleanLocks([l.element])[0];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ element: key, source_version_id: l.source_version_id });
  }
  return out;
}
