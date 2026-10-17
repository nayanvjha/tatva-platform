'use client';

import { AdminVerificationList } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { useOnline } from '@/components/ui/useOnline';
import { SessionEndedDialog } from '@/components/verification/SessionEnded';
import { adminRead, isSignedOut, onSignedOut } from '@/lib/admin-client';
import { QUEUE_COPY, queueSignature } from '@/lib/verification-queue';
import { takeDecisionNotice } from '@/lib/verification-session';
import styles from './queue.module.css';
import { SEARCH_ID } from './QueueToolbar';

export const QUEUE_ID = 'verification-queue';
/** How often an open queue checks itself while the tab is visible. */
const CHECK_MS = 60_000;

const rowLinks = () =>
  Array.from(document.querySelectorAll<HTMLAnchorElement>(`#${QUEUE_ID} tbody td:first-child a`));

function typing(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT'
  );
}

/**
 * The live parts of ADM-03 above the table:
 *
 * - "Return after a decision": the page-top success Banner handed over by ADM-24, with focus on
 *   the first row (the one that took the decided row's place).
 * - "Stale on return" (PROPOSED): when the tab is shown again, every minute while visible, the
 *   same view is read in the background; if it changed, "This list changed while you were away."
 *   with Refresh, and nothing moves until then.
 * - "Refresh failed, rows kept": the background read failed; the rows stay under the warning.
 * - "Session ended": the background read found the session over; "Sign in" returns here with
 *   the same tab and filters (the URL).
 * - Keyboard (PROPOSED, D-P7-27): `/` focuses search, `j` and `k` move between rows, Enter
 *   opens, `o` opens the oldest.
 */
export function QueueWatcher({
  query,
  signature,
  oldestHref,
}: {
  /** The route 6 query of this view. */
  query: string;
  signature: string;
  oldestHref: string | null;
}) {
  const router = useRouter();
  const online = useOnline();
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<'stale' | 'failed' | null>(null);
  const [signIn, setSignIn] = useState<string | null>(null);
  const [shown, setShown] = useState(signature);
  if (shown !== signature) {
    setShown(signature);
    setProblem(null);
  }
  const busy = useRef(false);

  useEffect(() => {
    const text = takeDecisionNotice();
    if (!text) return;
    // Read once after hydration: the hand-off lives in this tab's storage, never on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotice(text);
    rowLinks()[0]?.focus();
  }, []);

  useEffect(() => onSignedOut((href) => setSignIn(href)), []);

  const check = useCallback(async () => {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    try {
      const list = await adminRead(`/verifications${query}`, AdminVerificationList);
      setProblem(queueSignature(list) === signature ? null : 'stale');
    } catch (err) {
      if (!isSignedOut(err)) setProblem('failed');
    } finally {
      busy.current = false;
    }
  }, [query, signature]);

  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onShow);
    const t = setInterval(onShow, CHECK_MS);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      clearInterval(t);
    };
  }, [check]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === '/') {
        e.preventDefault();
        document.getElementById(SEARCH_ID)?.focus();
        return;
      }
      if (!navigator.onLine) return;
      if (e.key === 'o' && oldestHref) {
        e.preventDefault();
        router.push(oldestHref);
        return;
      }
      if (e.key !== 'j' && e.key !== 'k') return;
      const links = rowLinks();
      if (links.length === 0) return;
      e.preventDefault();
      const at = links.indexOf(document.activeElement as HTMLAnchorElement);
      const next =
        at < 0 ? 0 : Math.min(links.length - 1, Math.max(0, at + (e.key === 'j' ? 1 : -1)));
      links[next]?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [oldestHref, router]);

  return (
    <>
      {notice ? <Banner tone="success" title={notice} /> : null}
      {problem === 'stale' ? (
        <Banner
          tone="warning"
          title={QUEUE_COPY.stale}
          action={
            <Button
              variant="secondary"
              size="sm"
              disabled={!online}
              onClick={() => {
                setProblem(null);
                router.refresh();
              }}
            >
              Refresh
            </Button>
          }
        />
      ) : null}
      {problem === 'failed' ? (
        <Banner
          tone="warning"
          title={QUEUE_COPY.refreshFailed}
          action={
            <Button variant="secondary" size="sm" disabled={!online} onClick={() => void check()}>
              Try again
            </Button>
          }
        />
      ) : null}
      <SessionEndedDialog href={signIn} body={QUEUE_COPY.sessionQueue} />
    </>
  );
}

/** The table's frame: offline, loaded rows stay readable and do not open (ADM-03 "Offline"). */
export function QueueFrame({ children }: { children: ReactNode }) {
  const online = useOnline();
  return (
    <div
      id={QUEUE_ID}
      className={styles.queue}
      data-offline={online ? undefined : ''}
      onClickCapture={(e) => {
        if (!online && (e.target as HTMLElement).closest('tbody a')) e.preventDefault();
      }}
    >
      {children}
    </div>
  );
}
