import type { ConversationDetail, DeclineEnquiry, Message } from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, NetworkError } from './api';
import { markConversationRead, refreshBadge } from './inbox';
import { messagingApi } from './messaging';
import { usePolling } from './use-polling';

/**
 * One conversation (M-02, P9.10, P12.2-3). The newest page loads first and earlier pages come by
 * cursor; while the thread is focused and the app is in front it polls with `since` set to the
 * last `server_time` every 10 s (MVP-D-014, D-P9-11). Sends are optimistic bubbles that keep their
 * `client_msg_id`, so a retry is a safe replay (MSG-011, D-P9-27); nothing is queued across
 * restarts. Nothing here logs message text (MSG-018).
 */

/** The thread poll (MVP-D-014). */
export const THREAD_POLL_MS = 10_000;
/** The longest wait between polls after failures. */
export const THREAD_POLL_MAX_MS = 60_000;

export interface Pending {
  clientMsgId: string;
  kind: 'text';
  text: string;
  createdAt: string;
  state: 'sending' | 'failed';
  /** A refusal with words ("closed"); null means a retry may work. */
  reason: 'closed' | 'declined' | null;
}

export type ThreadStatus = 'loading' | 'ready' | 'not_found' | 'failed';
export type DeclineResult = 'ok' | 'already' | 'network' | 'blocked';
export type CallLinkResult = 'ok' | 'network' | 'quickly' | 'closed' | 'blocked' | 'invalid';

/** Keeps messages in server order with no duplicates (a poll overlaps by design). */
export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) =>
    a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at < b.created_at ? -1 : 1,
  );
}

const retryable = (err: unknown) =>
  err instanceof NetworkError ||
  !(err instanceof ApiError) ||
  err.status >= 500 ||
  err.code === 'UNEXPECTED_RESPONSE';

export interface Thread {
  status: ThreadStatus;
  /** The last load or poll failed for want of a network. */
  offline: boolean;
  detail: ConversationDetail | null;
  messages: Message[];
  pending: Pending[];
  hasEarlier: boolean;
  loadingEarlier: boolean;
  /** Sending is paused (429) from `from` until `until` (epoch ms), or null. */
  rateLimit: { from: number; until: number } | null;
  reload: () => void;
  loadEarlier: () => void;
  /** Reads the detail and polls now: after a block or a report elsewhere (P10). */
  refresh: () => void;
  send: (text: string) => void;
  retry: (clientMsgId: string) => void;
  /** Removes a refused bubble and returns its text for the composer ("Edit"). */
  edit: (clientMsgId: string) => string;
  sendCallLink: (url: string) => Promise<CallLinkResult>;
  decline: (body: DeclineEnquiry) => Promise<DeclineResult>;
  markRead: (messageId: string) => void;
}

export function useThread(id: string, { focused }: { focused: boolean }): Thread {
  const [status, setStatus] = useState<ThreadStatus>('loading');
  const [offline, setOffline] = useState(false);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [rateLimit, setRateLimit] = useState<{ from: number; until: number } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const since = useRef<string | null>(null);
  const lastRead = useRef<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const take = useCallback((incoming: Message[]) => {
    setMessages((m) => mergeMessages(m, incoming));
    const ids = new Set(incoming.map((m) => m.client_msg_id).filter(Boolean));
    if (ids.size > 0) setPending((p) => p.filter((x) => !ids.has(x.clientMsgId)));
  }, []);

  const refreshDetail = useCallback(async () => {
    try {
      const d = await messagingApi.detail(id);
      if (live.current) setDetail(d);
    } catch {
      // The next poll or reload tries again.
    }
  }, [id]);

  useEffect(() => {
    let active = true;
    since.current = null;
    void Promise.all([messagingApi.detail(id), messagingApi.messages(id)])
      .then(([d, page]) => {
        if (!active) return;
        setDetail(d);
        setMessages(page.data);
        setCursor(page.next_cursor);
        since.current = page.server_time;
        setOffline(false);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && (err.code === 'NOT_FOUND' || err.status === 404)) {
          setStatus('not_found');
          return;
        }
        setOffline(err instanceof NetworkError && !err.timedOut);
        // A thread already on screen stays readable (M-02 "Offline, cached thread").
        setStatus((s) => (s === 'ready' ? 'ready' : 'failed'));
      });
    return () => {
      active = false;
    };
  }, [id, attempt]);

  const poll = useCallback(async () => {
    if (!since.current) return;
    try {
      const page = await messagingApi.messages(id, `?since=${encodeURIComponent(since.current)}`);
      if (!live.current) return;
      since.current = page.server_time;
      setOffline(false);
      if (page.data.length > 0) {
        take(page.data);
        // A status change arrives as a system line (declined, reopened, member left).
        if (page.data.some((m) => m.kind === 'system')) void refreshDetail();
      }
    } catch (err) {
      if (live.current) setOffline(err instanceof NetworkError && !err.timedOut);
      throw err;
    }
  }, [id, take, refreshDetail]);

  usePolling(poll, {
    enabled: focused && status === 'ready',
    intervalMs: THREAD_POLL_MS,
    maxBackoffMs: THREAD_POLL_MAX_MS,
  });

  const loadEarlier = useCallback(() => {
    if (!cursor || loadingEarlier) return;
    setLoadingEarlier(true);
    messagingApi
      .messages(id, `?cursor=${encodeURIComponent(cursor)}`)
      .then((page) => {
        if (!live.current) return;
        take(page.data);
        setCursor(page.next_cursor);
      })
      .catch(() => undefined)
      .finally(() => live.current && setLoadingEarlier(false));
  }, [id, cursor, loadingEarlier, take]);

  const deliver = useCallback(
    async (p: Pending) => {
      try {
        const message = await messagingApi.send(id, { body: p.text, client_msg_id: p.clientMsgId });
        if (!live.current) return;
        take([message]);
        setPending((all) => all.filter((x) => x.clientMsgId !== p.clientMsgId));
        // The professional's first reply accepts the enquiry (ENQUIRY-005): the strip goes.
        if (detail?.status === 'new' && detail.counterpart.kind === 'homeowner') {
          void refreshDetail();
        }
      } catch (err) {
        if (!live.current) return;
        let reason: Pending['reason'] = null;
        if (err instanceof ApiError) {
          if (err.code === 'RATE_LIMITED') {
            const s = Number(err.details.retry_after_s ?? 60);
            const from = Date.now();
            setRateLimit({ from, until: from + Math.max(1, s) * 1000 });
          } else if (
            err.code === 'CONVERSATION_CLOSED' ||
            err.code === 'ACCOUNT_SUSPENDED' ||
            err.code === 'BLOCKED'
          ) {
            // A block placed meanwhile (SAFETY-003) reads like a closed thread: the draft stays,
            // there is no retry, and the detail turns the footer to the blocked one.
            reason = err.details.reason === 'declined' ? 'declined' : 'closed';
            void refreshDetail();
            void poll().catch(() => undefined);
          } else if (!retryable(err)) {
            reason = 'closed';
          }
        }
        setPending((all) =>
          all.map((x) => (x.clientMsgId === p.clientMsgId ? { ...x, state: 'failed', reason } : x)),
        );
      }
    },
    [id, detail, take, refreshDetail, poll],
  );

  const send = useCallback(
    (text: string) => {
      const p: Pending = {
        clientMsgId: uuidV4(),
        kind: 'text',
        text,
        createdAt: new Date().toISOString(),
        state: 'sending',
        reason: null,
      };
      setPending((all) => [...all, p]);
      void deliver(p);
    },
    [deliver],
  );

  const retry = useCallback(
    (clientMsgId: string) => {
      const p = pending.find((x) => x.clientMsgId === clientMsgId);
      if (!p || p.state === 'sending') return;
      const again: Pending = { ...p, state: 'sending', reason: null };
      setPending((all) => all.map((x) => (x.clientMsgId === clientMsgId ? again : x)));
      void deliver(again);
    },
    [pending, deliver],
  );

  const edit = useCallback(
    (clientMsgId: string) => {
      const p = pending.find((x) => x.clientMsgId === clientMsgId);
      setPending((all) => all.filter((x) => x.clientMsgId !== clientMsgId));
      return p?.text ?? '';
    },
    [pending],
  );

  const sendCallLink = useCallback(
    async (url: string): Promise<CallLinkResult> => {
      try {
        const message = await messagingApi.send(id, {
          kind: 'call_link',
          url,
          client_msg_id: uuidV4(),
        });
        take([message]);
        return 'ok';
      } catch (err) {
        if (!(err instanceof ApiError)) return 'network';
        if (err.code === 'RATE_LIMITED') return 'quickly';
        if (err.code === 'CALL_LINK_INVALID') return 'invalid';
        if (err.code === 'BLOCKED') {
          void refreshDetail();
          return 'blocked';
        }
        if (err.code === 'CONVERSATION_CLOSED' || err.code === 'ACCOUNT_SUSPENDED') {
          void refreshDetail();
          return 'closed';
        }
        return 'network';
      }
    },
    [id, take, refreshDetail],
  );

  const decline = useCallback(
    async (body: DeclineEnquiry): Promise<DeclineResult> => {
      try {
        const d = await messagingApi.decline(id, body);
        setDetail(d);
        await poll().catch(() => undefined);
        void refreshBadge();
        return 'ok';
      } catch (err) {
        if (err instanceof ApiError && err.code === 'DECLINE_NOT_ALLOWED') {
          void refreshDetail();
          return 'already';
        }
        if (err instanceof ApiError && err.code === 'BLOCKED') {
          void refreshDetail();
          return 'blocked';
        }
        return 'network';
      }
    },
    [id, poll, refreshDetail],
  );

  const markRead = useCallback(
    (messageId: string) => {
      if (lastRead.current === messageId) return;
      lastRead.current = messageId;
      markConversationRead(id);
      messagingApi
        .markRead(id, messageId)
        .then(() => refreshBadge())
        .catch(() => {
          // The next visible message tries again.
          if (lastRead.current === messageId) lastRead.current = null;
        });
    },
    [id],
  );

  const refresh = useCallback(() => {
    void refreshDetail();
    void poll().catch(() => undefined);
  }, [refreshDetail, poll]);

  return {
    status,
    offline,
    detail,
    messages,
    pending,
    hasEarlier: !!cursor,
    loadingEarlier,
    rateLimit,
    reload: () => {
      setStatus((s) => (s === 'ready' ? s : 'loading'));
      setAttempt((a) => a + 1);
    },
    loadEarlier,
    refresh,
    send,
    retry,
    edit,
    sendCallLink,
    decline,
    markRead,
  };
}
