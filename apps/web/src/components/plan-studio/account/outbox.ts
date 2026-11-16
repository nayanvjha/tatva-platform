import { PlanSceneAny, type PlanScene } from '@tatva/contracts';
import { z } from 'zod';
import { deviceRead, deviceRemove, deviceWrite } from '../store';

/**
 * DS-010 (BF-081; D-DS row, REVIEW): the offline queue for the account copy. One entry per
 * design, holding only the newest unsent scene, its `base_version` and the time (later edits
 * replace it). It survives a reload or a crash, so the next open can offer "Restore them". It
 * holds the member's own plan only, never a token.
 */
export const OUTBOX_PREFIX = 'tatva.plans.outbox.v1.';
export const outboxKey = (planId: string) => `${OUTBOX_PREFIX}${planId}`;

/** The database's cap on a stored scene (`home_plan_versions_scene_ck`, 2 MB). */
export const MAX_SCENE_BYTES = 2 * 1024 * 1024;

/** Retry waits after a network or server failure (proposal): 5 s, 15 s, 60 s, then every 60 s. */
export const BACKOFF_MS = [5_000, 15_000, 60_000] as const;
export function backoffMs(attempt: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempt, 0), BACKOFF_MS.length - 1)]!;
}

const Entry = z
  .object({
    scene: PlanSceneAny,
    base_version: z.number().int().min(1),
    at: z.string(),
  })
  .strict();
export interface OutboxEntry {
  scene: PlanScene;
  base_version: number;
  at: string;
}

export function readOutbox(planId: string): OutboxEntry | null {
  const parsed = Entry.safeParse(deviceRead(outboxKey(planId)));
  return parsed.success ? (parsed.data as OutboxEntry) : null;
}

/** Keeps the newest unsent scene; false when the browser would not keep it. */
export function writeOutbox(planId: string, entry: OutboxEntry): boolean {
  return deviceWrite(outboxKey(planId), entry);
}

export function clearOutbox(planId: string): void {
  deviceRemove(outboxKey(planId));
}

/** The size of the body that would be sent, in bytes (UTF-8). */
export function sceneBytes(scene: PlanScene): number {
  return new TextEncoder().encode(JSON.stringify(scene)).length;
}

export function tooLarge(scene: PlanScene): boolean {
  return sceneBytes(scene) > MAX_SCENE_BYTES;
}

/** Every outbox key in this browser (for "Sign out": clear them after asking). */
export function outboxKeys(storage: Storage | null = safeStorage()): string[] {
  if (!storage) return [];
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(OUTBOX_PREFIX)) keys.push(k);
  }
  return keys;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * DS-010 security: "Sign out" clears every outbox entry. The changes are not lost: each one is
 * already saved in this browser as a design (BF-080 saves before the account copy is sent).
 */
export function clearAllOutboxes(storage: Storage | null = safeStorage()): number {
  const keys = outboxKeys(storage);
  for (const k of keys) {
    try {
      storage?.removeItem(k);
    } catch {
      /* storage blocked: nothing to remove */
    }
  }
  return keys.length;
}
