import { useEffect, useState } from 'react';
import { fetchPrivateLink } from './private-link-fetch';

/**
 * LIVE-03: a private image (an `ai_input` room photo, an `ai_output` design) loads on the phone
 * from its signed link directly, as a plain GET with no Authorization header and no redirect.
 * The old source (`GET /files/{id}` with a bearer header, then a 302 to storage) did not show on
 * iOS. Links are kept in memory only, keyed by file and variant, and reused while more than a
 * minute of their 5-minute life is left. Nothing is written to disk.
 */
const cache = new Map<string, { url: string; expiresAt: number }>();
const MARGIN_MS = 60_000;

function fresh(key: string): string | null {
  const hit = cache.get(key);
  return hit && hit.expiresAt - Date.now() > MARGIN_MS ? hit.url : null;
}

/** Test only. */
export function clearPrivateLinks(): void {
  cache.clear();
}

/**
 * The signed link for one of the member's own files. `attempt` above 0 (a "Load again") skips the
 * cache and asks the server for a new link. `url` is null while loading; `failed` is true when the
 * server refused or could not be reached. A null `fileId` (nothing to show yet) asks for nothing.
 */
export function usePrivateLink(
  fileId: string | null,
  variant: 'display' | 'thumb',
  attempt = 0,
): { url: string | null; failed: boolean } {
  const key = fileId ? `${fileId}:${variant}` : '';
  const [state, setState] = useState<{ for: string; url: string | null; failed: boolean }>(() => ({
    for: `${key}:${attempt}`,
    url: key && attempt === 0 ? fresh(key) : null,
    failed: false,
  }));
  const current = `${key}:${attempt}`;
  if (state.for !== current) {
    setState({ for: current, url: key && attempt === 0 ? fresh(key) : null, failed: false });
  }
  useEffect(() => {
    if (!fileId || (attempt === 0 && fresh(key))) return;
    if (attempt > 0) cache.delete(key);
    let active = true;
    fetchPrivateLink(fileId, variant)
      .then((link) => {
        cache.set(key, link);
        if (active) setState({ for: current, url: link.url, failed: false });
      })
      .catch(() => {
        if (active) setState({ for: current, url: null, failed: true });
      });
    return () => {
      active = false;
    };
  }, [fileId, variant, attempt, key, current]);
  return state.for === current
    ? { url: state.url, failed: state.failed }
    : { url: null, failed: false };
}
