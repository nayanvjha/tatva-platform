import { File, Paths } from 'expo-file-system';
import type { ZodType } from 'zod';

/**
 * Offline copies of discovery reads (D-P8-37, DISCOVERY-009): JSON in the app's cache directory
 * for 24 hours, so a list opened offline shows what was last loaded with "Last updated {time}".
 * Only structured reads are cached (filters and ids); search text is never written to disk.
 * Every failure reads as "nothing cached": the cache can only help, never break a screen.
 */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface Entry {
  saved_at: string;
  value: unknown;
}

/** A short stable name for a cache key (FNV-1a), so file names stay plain. */
export function cacheFileName(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `tatva-discovery-${(h >>> 0).toString(16)}.json`;
}

const fileFor = (key: string) => new File(Paths.cache, cacheFileName(key));

export async function readCache<T>(
  key: string,
  schema: ZodType<T>,
  now = Date.now(),
): Promise<{ value: T; savedAt: string } | null> {
  try {
    const file = fileFor(key);
    if (!file.exists) return null;
    const entry = JSON.parse(await file.text()) as Entry;
    if (now - Date.parse(entry.saved_at) > CACHE_TTL_MS) {
      file.delete();
      return null;
    }
    const parsed = schema.safeParse(entry.value);
    return parsed.success ? { value: parsed.data, savedAt: entry.saved_at } : null;
  } catch {
    return null;
  }
}

export function writeCache(key: string, value: unknown, now = new Date()): void {
  try {
    const entry: Entry = { saved_at: now.toISOString(), value };
    const file = fileFor(key);
    if (!file.exists) file.create();
    file.write(JSON.stringify(entry));
  } catch {
    // A full or unavailable cache directory only means no offline copy.
  }
}

/** Forgets one copy (a profile or project that is no longer available). */
export function dropCache(key: string): void {
  try {
    const file = fileFor(key);
    if (file.exists) file.delete();
  } catch {
    // Nothing to forget.
  }
}
