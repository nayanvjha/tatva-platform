import { ConversationList, type ConversationSummary } from '@tatva/contracts';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api, NetworkError } from './api';

/**
 * The inbox (M-01), the tab badge and the home blocks (P-10, H-11) for phase 4.7. No timer: the
 * list refreshes on focus, on return to the foreground and on pull (D-P9-12). Nothing here logs
 * message text (MSG-018).
 */

export type InboxFilter = 'all' | 'new';

/** Inbox page size (D-P9-33): 20 per page, the API caps it at 50. */
export const INBOX_PAGE = 20;

export const inboxApi = {
  list: (filter: InboxFilter, cursor: string | null = null, limit = INBOX_PAGE) => {
    const q = new URLSearchParams({ filter, limit: String(limit) });
    if (cursor) q.set('cursor', cursor);
    return api.request(`/conversations?${q.toString()}`, { schema: ConversationList });
  },
};

// -----------------------------------------------------------------------------------------------
// The last loaded inbox, in memory only (D-P9-71): the offline and refresh-failed faces show it
// with "Last updated {time}". It is keyed by the member and the side, so another account or the
// other role never sees it, and it is never written to disk because rows carry message text.

interface Snapshot {
  rows: ConversationSummary[];
  nextCursor: string | null;
  newTotal: number | null;
  loadedAt: string;
}
const snapshots = new Map<string, Snapshot>();

// -----------------------------------------------------------------------------------------------
// The Messages tab badge (D-P9-19): conversations with unread messages for the active role.

let unread = 0;
const listeners = new Set<() => void>();
function setUnread(n: number) {
  if (n === unread) return;
  unread = n;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useUnreadBadge(): number {
  return useSyncExternalStore(
    subscribe,
    () => unread,
    () => unread,
  );
}

/** Reads the count with the smallest page; a failure keeps the last count. */
export async function refreshBadge(): Promise<void> {
  try {
    const page = await inboxApi.list('all', null, 1);
    setUnread(page.meta.unread_conversations);
  } catch {
    // The badge waits for the next refresh.
  }
}

/** Drops the read conversation from the badge at once ("Returning, row read"). */
export function markConversationRead(id: string): void {
  let dropped = false;
  for (const [k, s] of snapshots) {
    if (!s.rows.some((r) => r.id === id && r.unread_count > 0)) continue;
    dropped = true;
    snapshots.set(k, {
      ...s,
      rows: s.rows.map((r) => (r.id === id ? { ...r, unread_count: 0 } : r)),
    });
  }
  if (dropped) setUnread(Math.max(0, unread - 1));
}

/**
 * Refreshes the badge while signed in with a role: on mount, on a role change and on return to
 * the foreground. Signed out clears it.
 */
export function useBadgeRefresh(key: string | null): void {
  useEffect(() => {
    if (!key) {
      setUnread(0);
      return undefined;
    }
    void refreshBadge();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshBadge();
    });
    return () => sub.remove();
  }, [key]);
}

// -----------------------------------------------------------------------------------------------

export interface Inbox {
  rows: ConversationSummary[];
  status: 'loading' | 'ready' | 'failed';
  /** A refresh failed while rows are on screen ("Refresh failed, cached"). */
  refreshFailed: boolean;
  offline: boolean;
  loadedAt: string | null;
  newTotal: number | null;
  hasMore: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  refresh: () => void;
  loadMore: () => void;
}

/**
 * One filter of the inbox for one member and side. The first page reloads on focus and on
 * return to the foreground; rows on screen stay while it loads, and never reorder under the finger
 * except on those refreshes (M-01 "Returning, row read").
 */
export function useInbox(owner: string | null, filter: InboxFilter): Inbox {
  const key = owner ? `${owner}|${filter}` : null;
  const [snap, setSnap] = useState<{ key: string | null; value: Snapshot | null }>(() => ({
    key,
    value: key ? (snapshots.get(key) ?? null) : null,
  }));
  if (snap.key !== key) setSnap({ key, value: key ? (snapshots.get(key) ?? null) : null });
  const [problem, setProblem] = useState<'none' | 'offline' | 'failed'>('none');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const run = useRef(0);

  const load = useCallback(
    async (pull = false) => {
      if (!key) return;
      const mine = ++run.current;
      if (pull) setRefreshing(true);
      try {
        const page = await inboxApi.list(filter);
        if (mine !== run.current) return;
        const value: Snapshot = {
          rows: page.data,
          nextCursor: page.next_cursor,
          newTotal: page.meta.new_total,
          loadedAt: new Date().toISOString(),
        };
        snapshots.set(key, value);
        setSnap({ key, value });
        setUnread(page.meta.unread_conversations);
        setProblem('none');
      } catch (err) {
        if (mine !== run.current) return;
        setProblem(err instanceof NetworkError && !err.timedOut ? 'offline' : 'failed');
      } finally {
        if (mine === run.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [key, filter],
  );

  useFocusEffect(
    useCallback(() => {
      // Back from a thread: show the row read at once, then refresh.
      if (key && snapshots.has(key)) setSnap({ key, value: snapshots.get(key) ?? null });
      void load();
    }, [key, load]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void load();
    });
    return () => sub.remove();
  }, [load]);

  const value = snap.key === key ? snap.value : null;
  const loadMore = useCallback(() => {
    if (!key || !value?.nextCursor || loadingMore) return;
    const cursor = value.nextCursor;
    setLoadingMore(true);
    inboxApi
      .list(filter, cursor)
      .then((page) => {
        const current = snapshots.get(key);
        if (!current || current.nextCursor !== cursor) return;
        const seen = new Set(current.rows.map((r) => r.id));
        const next: Snapshot = {
          ...current,
          rows: [...current.rows, ...page.data.filter((r) => !seen.has(r.id))],
          nextCursor: page.next_cursor,
        };
        snapshots.set(key, next);
        setSnap({ key, value: next });
      })
      .catch(() => setProblem('failed'))
      .finally(() => setLoadingMore(false));
  }, [key, filter, value, loadingMore]);

  return {
    rows: value?.rows ?? [],
    status: value ? 'ready' : loading ? 'loading' : 'failed',
    refreshFailed: !!value && problem !== 'none',
    offline: problem === 'offline',
    loadedAt: value?.loadedAt ?? null,
    newTotal: value?.newTotal ?? null,
    hasMore: !!value?.nextCursor,
    loadingMore,
    refreshing,
    refresh: () => void load(true),
    loadMore,
  };
}

/** Tests only. */
export function resetInbox(): void {
  snapshots.clear();
  unread = 0;
  listeners.clear();
}
