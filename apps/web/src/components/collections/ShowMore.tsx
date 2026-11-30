'use client';

import { CollectionItemsResponse, type CollectionItemCard } from '@tatva/contracts';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { memberFetch } from '@/lib/member-api';
import { CardGrid } from './CollectionCard';
import styles from './collections.module.css';

/** The next page's address: the listing's own filters plus the cursor (the no-script fallback). */
export function showMoreHref(path: string, pageQuery: string, cursor: string): string {
  const q = new URLSearchParams(pageQuery);
  q.set('cursor', cursor);
  return `${path}?${q.toString()}`;
}

/** New cards after the ones already shown, never the same card twice. */
export function appendCards(
  shown: CollectionItemCard[],
  next: CollectionItemCard[],
): CollectionItemCard[] {
  const seen = new Set(shown.map((c) => c.id));
  return [...shown, ...next.filter((c) => !seen.has(c.id))];
}

/**
 * G-07 gap: a filtered listing's grid with "Show more" that adds the next page below the cards
 * already shown, by the API's cursor, without leaving the page. The address stays the first page
 * (shareable; the cursor is never written into it). Without script the link still opens the next
 * page. Focus moves to the first new card and a polite status says how many were added. The new
 * cards are drawn below, so nothing above them moves.
 */
export function ShowMoreGrid({
  items,
  label,
  saveOn,
  slug,
  apiQuery,
  path,
  pageQuery,
  nextCursor,
}: {
  items: CollectionItemCard[];
  label: string;
  saveOn: boolean;
  /** The collection's slug (the items route). */
  slug: string;
  /** The exact query the server read the first page with (filters, a forced node, limit), no cursor. */
  apiQuery: string;
  /** The listing's path and its own query string (for the no-script link). */
  path: string;
  pageQuery: string;
  nextCursor: string | null;
}) {
  const [cards, setCards] = useState(items);
  const [cursor, setCursor] = useState(nextCursor);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [status, setStatus] = useState('');
  const [focusFrom, setFocusFrom] = useState<number | null>(null);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusFrom === null) return;
    const link = grid.current?.querySelectorAll<HTMLAnchorElement>(
      '[data-testid="collection-card"] > a',
    )[focusFrom];
    link?.focus({ preventScroll: true });
    // One-shot: clear the request once focus has moved (the focus itself is the side effect).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFocusFrom(null);
  }, [focusFrom]);

  const more = async (e: MouseEvent<HTMLAnchorElement>) => {
    if (!cursor || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    if (state === 'loading') return;
    setState('loading');
    const q = new URLSearchParams(apiQuery);
    q.set('cursor', cursor);
    const r = await memberFetch(
      `/collections/${encodeURIComponent(slug)}/items?${q.toString()}`,
      CollectionItemsResponse,
    );
    if (!r.ok) {
      setState('failed');
      setStatus('More designs could not be loaded. Try again.');
      return;
    }
    const next = appendCards(cards, r.data.data);
    const added = next.length - cards.length;
    setFocusFrom(added > 0 ? cards.length : null);
    setCards(next);
    setCursor(r.data.next_cursor);
    setState('idle');
    setStatus(added === 1 ? '1 more design shown.' : `${added} more designs shown.`);
  };

  return (
    <>
      <div ref={grid}>
        <CardGrid items={cards} saveOn={saveOn} label={label} />
      </div>
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
      {state === 'failed' ? (
        <p className={styles.muted}>More designs could not be loaded. Try again.</p>
      ) : null}
      {cursor ? (
        <a
          href={showMoreHref(path, pageQuery, cursor)}
          onClick={(e) => void more(e)}
          aria-busy={state === 'loading' || undefined}
          data-testid="show-more"
        >
          {state === 'loading' ? 'Loading more designs' : 'Show more'}
        </a>
      ) : null}
    </>
  );
}
